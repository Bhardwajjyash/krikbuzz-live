import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const revision = '311454e83bc784267fd7eef5940ee854144abbec'
const repo = 'Xenova/flan-t5-small'
const files = {
  'config.json': 'a405fa336368f00e595e3a3f8f445e0318996f6d277008df11a577425a58e28d',
  'generation_config.json': '6a6163360ca1826ba86f43d38af8d46d960b14a43090b619a5604e0b0bbf896c',
  'tokenizer_config.json': '8463612fde6595bf924e405f08192e1c58887e71332db2b9b287052dd3e180e1',
  'tokenizer.json': 'd7af4599a1914d04aaf44839418757f40ccca4c78033edeba369484978378335',
  'onnx/decoder_model_merged_quantized.onnx':
    '73e2e942503221d7844715a8d824f68d8a2e878483f1c923849c177f0c441df1',
  'onnx/encoder_model_quantized.onnx':
    '968ce399b8dcdfd4c36833db51e9f78f327f7272ee9e2777fc2b3c8693208e90',
}

for (const [file, expected] of Object.entries(files)) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`https://huggingface.co/${repo}/resolve/${revision}/${file}`, {
        signal: AbortSignal.timeout(120000),
      })
      if (!response.ok) throw Error('Model download returned ' + response.status)
      const buffer = Buffer.from(await response.arrayBuffer())
      if (createHash('sha256').update(buffer).digest('hex') !== expected)
        throw Error('Model checksum mismatch for ' + file)
      const path = join('models', repo, file)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, buffer)
      console.log('Verified ' + file)
      break
    } catch (error) {
      if (attempt === 2) throw error
      await pause(1500)
    }
  }
}
