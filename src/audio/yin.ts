/**
 * YIN Pitch Detection Algorithm
 * Reference: De Cheveigné, A., & Kawahara, H. (2002). 
 * YIN, a fundamental frequency estimator for speech and music.
 */

export interface YinResult {
  frequency: number; // In Hz, or -1 if no pitch detected
  confidence: number; // 0 to 1
  probability: number;
}

export interface YinOptions {
  threshold?: number; // Absolute threshold, default 0.15
  minFreq?: number;   // Lowest frequency to detect (Hz), default 65 (supports Drop D/C)
  maxFreq?: number;   // Highest frequency to detect (Hz), default 1500 (supports 24th fret E6)
}

/**
 * Runs YIN pitch detection on a monophonic audio buffer.
 * @param buffer Float32Array of audio samples
 * @param sampleRate AudioContext sample rate (e.g. 44100 or 48000)
 * @param options YIN tuning parameters
 */
export function detectPitchYin(
  buffer: Float32Array,
  sampleRate: number,
  options: YinOptions = {}
): YinResult {
  const threshold = options.threshold ?? 0.15;
  const minFreq = options.minFreq ?? 65;
  const maxFreq = options.maxFreq ?? 1500;

  // Window size W is half the buffer size
  const bufferSize = buffer.length;
  const halfBufferSize = Math.floor(bufferSize / 2);

  // Minimum and maximum lag (tau) in samples based on target frequency range
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(halfBufferSize - 1, Math.ceil(sampleRate / minFreq));

  if (bufferSize < 512 || maxLag <= minLag) {
    return { frequency: -1, confidence: 0, probability: 0 };
  }

  // Check RMS energy to reject pure silence or low mic noise early
  let sumSquares = 0;
  for (let i = 0; i < bufferSize; i++) {
    sumSquares += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(sumSquares / bufferSize);
  if (rms < 0.005) {
    return { frequency: -1, confidence: 0, probability: 0 };
  }

  // Step 1: Difference function d(tau)
  const yinBuffer = new Float32Array(maxLag + 1);
  yinBuffer[0] = 0;

  for (let tau = 1; tau <= maxLag; tau++) {
    let diff = 0;
    for (let j = 0; j < halfBufferSize; j++) {
      const delta = buffer[j] - buffer[j + tau];
      diff += delta * delta;
    }
    yinBuffer[tau] = diff;
  }

  // Step 2: Cumulative Mean Normalized Difference Function (CMNDF)
  // d'(0) = 1
  // d'(tau) = d(tau) / [ (1/tau) * sum_{j=1}^{tau} d(j) ]
  let runningSum = 0;
  yinBuffer[0] = 1;

  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += yinBuffer[tau];
    if (runningSum === 0) {
      yinBuffer[tau] = 1;
    } else {
      yinBuffer[tau] = (yinBuffer[tau] * tau) / runningSum;
    }
  }

  // Step 3: Absolute threshold search
  // Find the first tau where d'(tau) < threshold
  let tauEstimate = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (yinBuffer[tau] < threshold) {
      // Find the local minimum starting from this point
      while (tau + 1 <= maxLag && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // If no tau was below threshold, find the global minimum in the valid search range
  if (tauEstimate === -1) {
    let minVal = 1.0;
    let bestTau = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (yinBuffer[tau] < minVal) {
        minVal = yinBuffer[tau];
        bestTau = tau;
      }
    }
    // If the global minimum is not clear enough, reject as unvoiced
    if (bestTau === -1 || minVal > 0.4) {
      return { frequency: -1, confidence: 0, probability: 0 };
    }
    tauEstimate = bestTau;
  }

  // Step 4: Parabolic interpolation around tauEstimate for sub-sample accuracy
  let betterTau = tauEstimate;
  if (tauEstimate > minLag && tauEstimate < maxLag) {
    const s0 = yinBuffer[tauEstimate - 1];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[tauEstimate + 1];
    const denominator = 2 * (2 * s1 - s0 - s2);
    if (denominator !== 0) {
      const delta = (s2 - s0) / denominator;
      betterTau = tauEstimate + delta;
    }
  }

  const fundamentalFreq = sampleRate / betterTau;

  // Sanity check frequency bounds
  if (fundamentalFreq < minFreq || fundamentalFreq > maxFreq) {
    return { frequency: -1, confidence: 0, probability: 0 };
  }

  // Confidence is 1 - CMNDF value at minimum (clamped between 0 and 1)
  const cmndfVal = yinBuffer[tauEstimate];
  const confidence = Math.max(0, Math.min(1, 1 - cmndfVal));

  return {
    frequency: fundamentalFreq,
    confidence,
    probability: confidence,
  };
}
