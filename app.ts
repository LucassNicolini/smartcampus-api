import type { FastifyInstance } from 'fastify'
import { buildApp } from './src/app.js'

const app: FastifyInstance = await buildApp()
await app.ready()

export default app.server
