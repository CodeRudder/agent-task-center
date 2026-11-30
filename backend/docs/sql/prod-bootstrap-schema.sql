-- PROD 全量 bootstrap schema (BUG-V5-03审计产物, 2026-11-30)
-- 基准: agent_task_test@今日修复后, 仅含实体所需8表, 已剔除漂移列
-- 前置: 需扩展 uuid-ossp; 空库执行, 幂等性由"空库一次性执行"保证
-- 剩余漂移列(isBlocked/blockedReason)已从tasks剔除——实体FinalTaskStatus无此字段(3态定案)

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

CREATE TABLE public.agent_stats (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    agent_id uuid NOT NULL,
    total_tasks integer DEFAULT 0 NOT NULL,
    completed_tasks integer DEFAULT 0 NOT NULL,
    accepted_tasks integer DEFAULT 0 NOT NULL,
    rejected_tasks integer DEFAULT 0 NOT NULL,
    avg_completion_time_hours numeric(10,2) DEFAULT '0'::numeric NOT NULL,
    on_time_rate numeric(5,2) DEFAULT '0'::numeric NOT NULL,
    period_type public.agent_stats_period_type_enum NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    calculated_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    "agentId" uuid NOT NULL,
    "periodType" public.agent_stats_periodtype_enum NOT NULL,
    "periodStart" date NOT NULL,
    "periodEnd" date NOT NULL,
    "totalTasks" integer DEFAULT 0 NOT NULL,
    "completedTasks" integer DEFAULT 0 NOT NULL,
    "acceptedTasks" integer DEFAULT 0 NOT NULL,
    "rejectedTasks" integer DEFAULT 0 NOT NULL,
    "avgCompletionTime" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
    "successRate" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.agents (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    type public.agents_type_enum DEFAULT 'developer'::public.agents_type_enum NOT NULL,
    status public.agents_status_enum DEFAULT 'offline'::public.agents_status_enum NOT NULL,
    max_concurrent_tasks integer DEFAULT 5 NOT NULL,
    api_token_hash character varying(255),
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    description text,
    capabilities text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    deleted_at timestamp without time zone,
    name character varying(100) NOT NULL,
    api_token_expires_at timestamp without time zone,
    last_api_access_at timestamp without time zone,
    role character varying(20) DEFAULT 'worker_agent'::character varying,
    token_key_id character varying(16)
);

CREATE TABLE public.api_access_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    agent_id character varying(100) NOT NULL,
    endpoint character varying(255) NOT NULL,
    method character varying(10) NOT NULL,
    status_code integer NOT NULL,
    response_time_ms integer,
    ip_address character varying(50),
    user_agent character varying(255),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.comments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    content text NOT NULL,
    task_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_type character varying(20) DEFAULT 'user'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.notifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    agent_id uuid NOT NULL,
    type character varying(50) NOT NULL,
    title character varying(255) NOT NULL,
    content text,
    read boolean DEFAULT false,
    data jsonb,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.task_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    category character varying(50),
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone,
    "defaultPriority" character varying(20) DEFAULT 'medium'::character varying,
    "defaultTitle" text,
    "defaultDescription" text,
    "defaultMetadata" jsonb,
    tags jsonb,
    "estimatedMinutes" integer DEFAULT 0,
    "usageCount" integer DEFAULT 0,
    "isActive" boolean DEFAULT true
);

CREATE TABLE public.tasks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    title character varying NOT NULL,
    description text,
    status public.tasks_status_enum DEFAULT 'todo'::public.tasks_status_enum NOT NULL,
    priority public.tasks_priority_enum DEFAULT 'medium'::public.tasks_priority_enum NOT NULL,
    progress integer DEFAULT 0 NOT NULL,
    "dueDate" timestamp without time zone,
    "assigneeId" uuid,
    "parentId" character varying,
    metadata jsonb,
    version integer NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp without time zone,
    "templateId" uuid,
    creator_id uuid
);

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying NOT NULL,
    password character varying NOT NULL,
    name character varying NOT NULL,
    avatar character varying,
    role character varying DEFAULT 'user'::character varying NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp without time zone,
    "feishuOpenId" character varying
);

CREATE INDEX "IDX_abd4cc922500b9e688dcef98bc" ON public.agents USING btree (api_token_hash);

CREATE INDEX "IDX_ac00d0040d177f68fd279a163b" ON public.agents USING btree (status);

CREATE UNIQUE INDEX "IDX_agents_token_key_id" ON public.agents USING btree (token_key_id);

CREATE UNIQUE INDEX "IDX_f1a92021ca96e9b28d3501456f" ON public.agent_stats USING btree (agent_id, period_type, period_start);

CREATE INDEX "IDX_f2cbb1d2070a1e8b4d71da9b23" ON public.agents USING btree (type);

CREATE INDEX idx_api_logs_agent_created ON public.api_access_logs USING btree (agent_id, created_at);

CREATE INDEX idx_api_logs_endpoint_created ON public.api_access_logs USING btree (endpoint, created_at);

CREATE INDEX idx_notifications_agent_id_created_at ON public.notifications USING btree (agent_id, created_at);

CREATE INDEX idx_notifications_agent_id_read ON public.notifications USING btree (agent_id, read);

CREATE INDEX idx_task_templates_category ON public.task_templates USING btree (category) WHERE (deleted_at IS NULL);

CREATE INDEX idx_task_templates_created_at ON public.task_templates USING btree (created_at DESC);

CREATE INDEX idx_task_templates_created_by ON public.task_templates USING btree (created_by) WHERE (deleted_at IS NULL);

CREATE INDEX idx_task_templates_name_search ON public.task_templates USING gin (to_tsvector('english'::regconfig, (name)::text));

CREATE INDEX idx_tasks_template_id ON public.tasks USING btree ("templateId") WHERE ("deletedAt" IS NULL);
