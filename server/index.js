import { createApp } from './app.js'
import { createEdge } from './edge.js'

const app = process.env.PRIMARY_URL ? await createEdge(process.env) : await createApp()
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '0.0.0.0'
await app.listen(port, host)
console.log('Krikbuzz Live running at http://localhost:' + port)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
