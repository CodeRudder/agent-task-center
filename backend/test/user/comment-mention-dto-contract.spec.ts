import 'reflect-metadata';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateCommentDto } from '../../src/modules/comment/dto/comment.dto';

/**
 * v1.0.17 hotfix DTO契约对齐测试（PM代位）——FE↔BE对接缝回归钉
 *
 * 背景：v1.0.16 PROD部署对FE e9bf4cf提交mentions=[username]，
 * BE DTO IsUUID校验层即拒（must be a UUID）——UI带@评论恒400（QA 13:58实证）。
 * 单元测试走service层绕过ValidationPipe，导致DTO接缝成为双套件空白带（QA漏测根因）。
 * 本套件直接钉住DTO层契约：username载荷必须通过校验（P1正典）。
 */
describe('CreateCommentDto → mentions契约（P1 username数组）', () => {
  const validate = (payload: any) => {
    const dto = plainToInstance(CreateCommentDto, payload);
    return validateSync(dto, { whitelist: true });
  };

  it('DTO-C1 username字符串数组应通过校验（FE e9bf4cf真实载荷）', () => {
    const errors = validate({ taskId: 't1', content: 'hi', mentions: ['alice', 'bob'] });
    expect(errors.filter((e) => e.property === 'mentions')).toHaveLength(0);
  });

  it('DTO-C2 单username应通过', () => {
    const errors = validate({ taskId: 't1', content: 'hi', mentions: ['alice'] });
    expect(errors.filter((e) => e.property === 'mentions')).toHaveLength(0);
  });

  it('DTO-C3 mentions缺省应通过（纯文本评论不受影响）', () => {
    const errors = validate({ taskId: 't1', content: 'hi' });
    expect(errors.filter((e) => e.property === 'mentions')).toHaveLength(0);
  });

  it('DTO-C4 非字符串元素应拒（载荷损坏防护）', () => {
    const errors = validate({ taskId: 't1', content: 'hi', mentions: [123, 'alice'] });
    expect(errors.some((e) => e.property === 'mentions')).toBe(true);
  });

  it('DTO-C5 空数组应通过（语义=无显式mention，仅正文解析）', () => {
    const errors = validate({ taskId: 't1', content: 'hi', mentions: [] });
    expect(errors.filter((e) => e.property === 'mentions')).toHaveLength(0);
  });

  it('DTO-C6 非数组载荷应拒', () => {
    const errors = validate({ taskId: 't1', content: 'hi', mentions: 'alice' });
    expect(errors.some((e) => e.property === 'mentions')).toBe(true);
  });
});

describe('CreateCommentDto → mentions防滥用上限（architect批准案）', () => {
  it('DTO-C7 超过20条应拒（ArrayMaxSize防滥用）', () => {
    const { plainToInstance: p2i } = require('class-transformer');
    const dto = p2i(CreateCommentDto, { taskId: 't1', content: 'hi', mentions: Array.from({ length: 21 }, (_, i) => `u${i}`) });
    const errors = validateSync(dto, { whitelist: true });
    expect(errors.some((e: any) => e.property === 'mentions')).toBe(true);
  });

  it('DTO-C8 恰20条应通过（边界含）', () => {
    const { plainToInstance: p2i } = require('class-transformer');
    const dto = p2i(CreateCommentDto, { taskId: 't1', content: 'hi', mentions: Array.from({ length: 20 }, (_, i) => `u${i}`) });
    const errors = validateSync(dto, { whitelist: true });
    expect(errors.filter((e: any) => e.property === 'mentions')).toHaveLength(0);
  });
});
