import { parentPort, workerData } from 'node:worker_threads'
import { pipeline, env, LogitsProcessorList } from '@huggingface/transformers'

env.allowRemoteModels = false
env.localModelPath = workerData
const pipe = await pipeline('text2text-generation', 'Xenova/flan-t5-small', {
  dtype: 'q8',
  device: 'cpu',
  session_options: { intraOpNumThreads: 1, interOpNumThreads: 1, enableCpuMemArena: false },
})
const letters = ['A', 'B', 'C', 'D', 'E']
const ids = letters.map((letter) => pipe.tokenizer.encode(letter, { add_special_tokens: false })[0])
async function rank(prompt, options) {
  const input =
    prompt + '\n' + options.map((option, i) => letters[i] + '. ' + option).join('\n') + '\nAnswer:'
  const processor = new LogitsProcessorList()
  const scores = []
  processor.push((tokens, logits) => {
    for (let i = 0; i < options.length; i++) scores.push({ index: i, score: logits.data[ids[i]] })
    return logits
  })
  await pipe(input, { max_new_tokens: 1, logits_processor: processor })
  return scores.sort((a, b) => b.score - a.score).map((item) => item.index)
}

parentPort.on('message', async ({ id, prompt, options }) => {
  try {
    if (options) parentPort.postMessage({ id, result: await rank(prompt, options) })
    else {
      const [prediction] = await pipe('Classify the following text as positive or negative: ' + prompt, {
        max_new_tokens: 4,
      })
      parentPort.postMessage({ id, result: prediction.generated_text.trim().toLowerCase() })
    }
  } catch {
    parentPort.postMessage({ id, result: null })
  }
})
parentPort.postMessage({ ready: true })
