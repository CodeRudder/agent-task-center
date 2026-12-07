import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BUG-08 (P2, QA复验 2026-12-08): POST /api/v1/agent/tasks/:taskId/comments 合法输入→500。
 *
 * 根因（容器 backend-test 异常栈实证）:
 *   QueryFailedError: insert or update on table "comments" violates foreign key
 *   constraint "FK_e6d38899c31997c45d128a8973b"
 *   detail: Key (author_id)=(<agentId>) is not present in table "users".
 *
 * V5 架构下 agent 是一等身份：tasks.creator_id/assignee_id 允许 agents|users 任一PK
 * （task.service.ts validateAssigneeId 应用级校验），notifications.recipient_id FK→agents。
 * 仅 comments.author_id 残留 V1"theirs"线 FK→users(id)，而 agent 面评论的作者身份
 * 语义上就是 agent 自己的 id（无任何 agent→users 映射，投影到任一 user id 均属伪造作者）。
 * 故放宽 DB 约束：删除该 FK，作者引用语义与 tasks/notifications 对齐（应用级保证）。
 *
 * 用户面不受影响：用户面写路径 authorId 恒为 JWT 解析出的 users.id；
 * 用户面读路径 author 关系为 LEFT JOIN，agent 评论 author 关联为 null，
 * stripCommentUsers（BUG-V108-03）已按 if(c.author) 守卫，优雅降级。
 */
export class Bug08RelaxCommentsAuthorFk1796684409434 implements MigrationInterface {
  name = 'Bug08RelaxCommentsAuthorFk1796684409434';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "FK_e6d38899c31997c45d128a8973b"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "comments" ADD CONSTRAINT "FK_e6d38899c31997c45d128a8973b" FOREIGN KEY ("author_id") REFERENCES "users"("id")`,
    );
  }
}
