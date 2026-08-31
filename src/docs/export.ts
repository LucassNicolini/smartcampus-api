import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { buildApp } from '../app.js'
import { prisma } from '../lib/prisma.js'

const target = resolve(process.argv[2] ?? 'openapi.json')

const app = await buildApp()

await app.ready()

const specification = app.swagger()
const paths = Object.keys((specification as { paths?: Record<string, unknown> }).paths ?? {})

await writeFile(target, `${JSON.stringify(specification, null, 2)}\n`, 'utf8')

app.log.info({ target, paths: paths.length }, 'openapi specification exported')

await app.close()
await prisma.$disconnect()
