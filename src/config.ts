export interface Config {
  port: number;
  mongoUrl: string;
  mongoDb: string;
  jwtSecret: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3003),
    mongoUrl: env.MONGO_URL ?? 'mongodb://localhost:27017',
    mongoDb: env.MONGO_DB ?? 'catalog',
    jwtSecret: env.JWT_SECRET ?? 'dev-secret-change-me',
  };
}
