import { DynamicModule, Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

export interface DatabaseModuleOptions {
  envVar: string;
  defaultUrl: string;
}

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(options: DatabaseModuleOptions): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DatabaseService,
          useFactory: () => {
            const url =
              process.env.DATABASE_URL ||
              process.env[options.envVar] ||
              options.defaultUrl;
            return new DatabaseService(url);
          },
        },
      ],
      exports: [DatabaseService],
    };
  }
}
