import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'server/prisma/schema.prisma',
  migrations: {
    path: 'server/prisma/migrations'
  },
  datasource: {
    url: process.env.DATABASE_URL
      ?? 'postgresql://explorearth:local-placeholder@localhost:5432/explorearth?schema=public'
  }
});
