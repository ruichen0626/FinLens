// Browser and Node share this scorer; the original Python model is never refit.
export function createScorer(model) {
  const vocabulary = new Map(model.terms.map((term, index) => [term, index]));
  const f32 = Math.fround;
  return function score(rawText) {
    // scikit-learn's lowercase preprocessor and char analyzer whitespace rule.
    // Path.read_text() in the training pipeline uses Python universal newlines.
    // Normalize CRLF before applying Python's Unicode whitespace definition.
    const text = rawText.replace(/\r\n?/g, '\n').toLowerCase()
      .replace(/[\t-\r\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]{2,}/gu, ' ');
    const chars = Array.from(text);
    const counts = new Map();
    for (let length = 2; length <= 5; length++) {
      for (let start = 0; start <= chars.length - length; start++) {
        const index = vocabulary.get(chars.slice(start, start + length).join(''));
        if (index !== undefined) counts.set(index, (counts.get(index) || 0) + 1);
      }
    }
    if (!counts.size) throw new Error('未找到模型可辨識的文字，請確認內容是可讀的中文財報。');
    const values = [];
    let squaredNorm = 0;
    // TF-IDF is float32 in the original vectorizer. Accumulate the norm in double
    // precision, then cast normalized features back to float32 before the dot.
    for (const [index, count] of counts) {
      const tf = f32(f32(Math.log(count)) + 1);
      const value = f32(tf * model.idf[index]);
      values.push([index, value]);
      squaredNorm += value * value;
    }
    const norm = Math.sqrt(squaredNorm);
    let decisionScore = model.intercept;
    for (const [index, value] of values) decisionScore += f32(value / norm) * model.weights[index];
    return { score: decisionScore, fraud: decisionScore > 0, matchedFeatures: counts.size,
      characters: chars.length, modelVersion: model.version };
  };
}
