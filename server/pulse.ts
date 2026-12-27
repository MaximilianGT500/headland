import { request as plain } from 'node:http'
import { request as safe } from 'node:https'
import { clientWire } from './wire.ts'

const { PORT = '8080', NODE_KEY } = process.env
const place = { host: '127.0.0.1', port: Number(PORT), path: '/healthz', timeout: 4000 }
const give = (well: boolean) => process.exit(well ? 0 : 1)

const call = NODE_KEY ? safe({ ...place, ...clientWire(NODE_KEY) }) : plain(place)
call.on('response', ({ statusCode }) => give(statusCode === 200))
call.on('timeout', () => give(false))
call.on('error', () => give(false))
call.end()
