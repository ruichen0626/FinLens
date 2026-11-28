import { createScorer } from './model-core.mjs';
import { explain } from './explain.mjs';
let scorer;
let model;
self.onmessage = async ({ data }) => {
  try {
    if (!scorer) {
      self.postMessage({ id: data.id, type: 'progress', message: '正在載入原始 SGD 模型…' });
      const response = await fetch('/model/sgd.json');
      if (!response.ok) throw new Error('模型載入失敗，請稍後重試。');
      model = await response.json();
      scorer = createScorer(model);
    }
    self.postMessage({ id: data.id, type: 'progress', message: '正在比對財報文字特徵…' });
    const result = scorer(data.text);
    self.postMessage({ id: data.id, type: 'result', result: { ...result, ...explain(model, data.text) } });
  } catch (error) {
    self.postMessage({ id: data.id, type: 'error', message: error.message || '分析失敗，請重試。' });
  }
};
