import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateAgentTaskDto } from '../../src/modules/agent-api/dto/agent-task.dto';

/**
 * P2 progress修复（QA报告"创建任务时携带progress字段被拒绝"）防回归。
 *
 * 根因: agent平面 POST /agent/tasks 的 CreateAgentTaskDto 此前未声明 progress，
 * 全局ValidationPipe (whitelist + forbidNonWhitelisted, src/main.ts) 将其判为
 * 未知属性 -> 400 "property progress should not exist"。主平面 CreateTaskDto
 * (test/task-progress.pipe.spec.ts) 早已覆盖，本spec钉住agent平面同一合同:
 *   progress (可选, 整数0..100) 接受; 越界/浮点/字符串 拒绝400。
 *
 * Pipe语义必须镜像 src/main.ts（含 enableImplicitConversion:false 显式钉死，
 * 回归目标: v1.1.2镜像曾用隐式转换让 progress:"50" 溜过 @IsInt）。
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const transformBody = (payload: unknown) =>
  pipe.transform(payload, { type: 'body', metatype: CreateAgentTaskDto as never });

describe('agent平面创建任务 progress DTO合同 (POST /agent/tasks, P2修复防回归)', () => {
  it('should_accept_progress_when_valid_integer_on_agent_create', async () => {
    for (const progress of [0, 50, 100]) {
      const dto = (await transformBody({ title: 'agent-progress-probe', progress })) as CreateAgentTaskDto;
      expect(dto.progress).toBe(progress);
    }
  });

  it('should_accept_agent_create_when_progress_absent', async () => {
    const dto = (await transformBody({ title: 'agent-progress-probe' })) as CreateAgentTaskDto;
    expect(dto.progress).toBeUndefined();
  });

  it('should_reject_progress_when_out_of_range_on_agent_create', async () => {
    for (const progress of [-1, 101, 1000]) {
      await expect(transformBody({ title: 'agent-progress-probe', progress })).rejects.toThrow(
        BadRequestException,
      );
    }
  });

  it('should_reject_progress_when_float_on_agent_create', async () => {
    await expect(transformBody({ title: 'agent-progress-probe', progress: 50.5 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should_reject_progress_when_string_on_agent_create', async () => {
    // 回归目标: 隐式转换会把 "50" -> 50 放行; 显式关闭后字符串必须400。
    await expect(transformBody({ title: 'agent-progress-probe', progress: '50' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should_reject_non_numeric_progress_on_agent_create', async () => {
    // 注: null不在此列 —— class-validator @IsOptional 对null跳过全部校验，
    // 与主平面CreateTaskDto合同一致(视为缺省)；其余非数字类型均须400。
    for (const bad of [true, { progress: 50 }, [50]]) {
      await expect(transformBody({ title: 'agent-progress-probe', progress: bad })).rejects.toThrow(
        BadRequestException,
      );
    }
  });
});
