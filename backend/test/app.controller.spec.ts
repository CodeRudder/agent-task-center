import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppController } from '../src/app.controller';

describe('AppController (health contract)', () => {
  let controller: AppController;
  const mockDataSource = { query: jest.fn().mockResolvedValue([[1]]) };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockDataSource.query.mockResolvedValue([[1]]);
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: DataSource, useValue: mockDataSource }],
    }).compile();

    controller = module.get<AppController>(AppController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should_return_ok_status_when_health_check_is_called', async () => {
    const result = await controller.healthCheck();
    expect(result.status).toBe('ok');
  });

  it('should_report_db_ok_when_select_1_succeeds', async () => {
    const result = await controller.healthCheck();
    expect(result.db).toBe('ok');
    expect(mockDataSource.query).toHaveBeenCalledWith('SELECT 1');
  });

  it('should_report_db_down_when_select_1_fails_but_stay_200', async () => {
    mockDataSource.query.mockRejectedValueOnce(new Error('connection refused'));
    const result = await controller.healthCheck();
    expect(result.db).toBe('down');
    expect(result.status).toBe('ok');
  });

  it('should_return_valid_iso_timestamp_when_health_check_is_called', async () => {
    const result = await controller.healthCheck();
    expect(result.timestamp).toBe(new Date(result.timestamp).toISOString());
  });

  it('should_return_numeric_uptime_when_health_check_is_called', async () => {
    const result = await controller.healthCheck();
    expect(typeof result.uptime).toBe('number');
    expect(result.uptime).toBeGreaterThanOrEqual(0);
  });
});
