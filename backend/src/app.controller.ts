import { Controller, Get } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Public } from './common/decorators/public.decorator';

@Controller()
export class AppController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  @Get('health')
  @Public()
  async healthCheck() {
    // DB probe (QA observation 2026-12-01: schema incidents kept health green)
    let db: 'ok' | 'down' = 'down';
    try {
      await this.dataSource.query('SELECT 1');
      db = 'ok';
    } catch {
      db = 'down';
    }

    return {
      status: 'ok',
      db,
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: '3.0.0',
    };
  }
}
