import { buildApp } from './app.js'
import { env } from './env.js'
import { prisma } from './lib/prisma.js'

async function main(): Promise<void> {
  const app = await buildApp()

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down')
    await app.close()
    await prisma.$disconnect()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))

  await app.listen({ port: env.PORT, host: env.HOST })
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
