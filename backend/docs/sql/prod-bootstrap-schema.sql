-- ============================================================================
-- V5 PROD Bootstrap Schema v3.0 (terminal state)
-- ============================================================================
-- 生成: 2026-11-30 | 签发: claw2-dev1 | 依据: TEST库终态schema-only导出(迁移链21/21全绿后)
-- 审计链: Ops终态复核21/21 + V4b/V4c校验 + QA终态收尾审计(待归档)
-- 终态特征:
--   * users/agents/tasks/comments 全snake_case(1712/1713/1714归一)
--   * ADR-002: 明文api_token不存在, 仅api_token_hash/token_key_id/api_token_expires_at
--   * tasks_status_enum 5值: todo/in_progress/review/done/blocked
--   * tasks软删除自供给: deleted_at + started_at
--   * 26表全量(含permissions/role_permissions/user_preferences/user_operation_logs/
--     project_members)
-- 用法(仅当PROD全新库): psql -U prod_admin -d agent_task_prod -f prod-bootstrap-schema.sql
-- 注意: 本文件不含业务数据; migrations表登记由应用侧TypeORM sync机制处理,勿手工插入
-- ============================================================================

--
-- PostgreSQL database dump
--

\restrict UYtIgMs1U0QdSG8IyegWwNKWTZKKDrdm02Pt5UcG6fIJyVJsEc8IurzWKKQm0Yf

-- Dumped from database version 15.17
-- Dumped by pg_dump version 15.17

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: agent_stats_period_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agent_stats_period_type_enum AS ENUM (
    'day',
    'week',
    'month',
    'all_time'
);


--
-- Name: agent_stats_periodtype_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agent_stats_periodtype_enum AS ENUM (
    'DAY',
    'WEEK',
    'MONTH',
    'ALL_TIME'
);


--
-- Name: agents_status_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agents_status_enum AS ENUM (
    'online',
    'offline',
    'busy',
    'ONLINE',
    'OFFLINE',
    'BUSY'
);


--
-- Name: agents_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agents_type_enum AS ENUM (
    'developer',
    'designer',
    'qa',
    'architect',
    'pm',
    'devops',
    'DEVELOPER',
    'DESIGNER',
    'QA',
    'ARCHITECT',
    'PM',
    'DEVOPS'
);


--
-- Name: project_member_role_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.project_member_role_enum AS ENUM (
    'owner',
    'admin',
    'member'
);


--
-- Name: task_status_history_changed_by_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.task_status_history_changed_by_type_enum AS ENUM (
    'user',
    'agent'
);


--
-- Name: tasks_priority_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.tasks_priority_enum AS ENUM (
    'low',
    'medium',
    'high',
    'urgent'
);


--
-- Name: tasks_status_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.tasks_status_enum AS ENUM (
    'todo',
    'in_progress',
    'review',
    'done',
    'blocked'
);


--
-- Name: update_task_leaf_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_task_leaf_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          -- 新增子任务时，将父任务标记为非叶子节点
          IF NEW.parent_id IS NOT NULL THEN
            UPDATE tasks SET is_leaf = false WHERE id = NEW.parent_id;
          END IF;
        ELSIF TG_OP = 'DELETE' THEN
          -- 删除子任务时，检查父任务是否还有其他子任务
          IF OLD.parent_id IS NOT NULL THEN
            UPDATE tasks 
            SET is_leaf = (
              SELECT NOT EXISTS(
                SELECT 1 FROM tasks WHERE parent_id = OLD.parent_id AND deleted_at IS NULL
              )
            )
            WHERE id = OLD.parent_id;
          END IF;
        END IF;
        
        RETURN NULL;
      END;
      $$;


--
-- Name: update_task_path(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_task_path() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.parent_id IS NULL THEN
          NEW.path := '/' || NEW.id::TEXT;
          NEW.level := 1;
        ELSE
          SELECT path || '/' || NEW.id::TEXT, level + 1
          INTO NEW.path, NEW.level
          FROM tasks
          WHERE id = NEW.parent_id;
        END IF;
        
        RETURN NEW;
      END;
      $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: agent_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_stats (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    agent_id uuid NOT NULL,
    total_tasks integer DEFAULT 0 NOT NULL,
    completed_tasks integer DEFAULT 0 NOT NULL,
    accepted_tasks integer DEFAULT 0 NOT NULL,
    rejected_tasks integer DEFAULT 0 NOT NULL,
    avg_completion_time_hours numeric(10,2) DEFAULT 0 NOT NULL,
    on_time_rate numeric(5,2) DEFAULT 0 NOT NULL,
    period_type character varying(20) NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    calculated_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_849e5f0c29851e56f3c5de09d5" CHECK (((period_type)::text = ANY ((ARRAY['day'::character varying, 'week'::character varying, 'month'::character varying, 'all_time'::character varying])::text[])))
);


--
-- Name: TABLE agent_stats; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.agent_stats IS 'Agent统计表（支持多时间周期）';


--
-- Name: COLUMN agent_stats.avg_completion_time_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agent_stats.avg_completion_time_hours IS '平均完成时间（小时）';


--
-- Name: COLUMN agent_stats.on_time_rate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agent_stats.on_time_rate IS '按时完成率（0-100）';


--
-- Name: COLUMN agent_stats.period_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agent_stats.period_type IS '统计周期：day-日, week-周, month-月, all_time-全部';


--
-- Name: agents; Type: TABLE; Schema: public; Owner: -
--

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


--
-- Name: COLUMN agents.description; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agents.description IS 'Agent描述（能力说明）';


--
-- Name: COLUMN agents.metadata; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agents.metadata IS '扩展元数据（动态属性）';


--
-- Name: api_access_logs; Type: TABLE; Schema: public; Owner: -
--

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


--
-- Name: attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    uploader_agent_id uuid NOT NULL,
    filename character varying(255) NOT NULL,
    mime_type character varying(100) NOT NULL,
    size_bytes bigint NOT NULL,
    storage_path character varying(500) NOT NULL,
    checksum_sha256 character(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(50) NOT NULL,
    description text,
    color character varying(7) DEFAULT '#10B981'::character varying NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: comment_histories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_histories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    comment_id uuid NOT NULL,
    content text NOT NULL,
    edited_by uuid NOT NULL,
    edited_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: comment_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_mentions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    comment_id uuid NOT NULL,
    mentioned_user_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    content text NOT NULL,
    task_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_type character varying(20) DEFAULT 'user'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    mentions jsonb,
    is_edited boolean DEFAULT false,
    parent_id uuid
);


--
-- Name: migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migrations (
    id integer NOT NULL,
    "timestamp" bigint NOT NULL,
    name character varying NOT NULL
);


--
-- Name: migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.migrations_id_seq OWNED BY public.migrations.id;


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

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


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    resource_type character varying(50),
    action character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.permissions_id_seq OWNED BY public.permissions.id;


--
-- Name: project_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role public.project_member_role_enum DEFAULT 'member'::public.project_member_role_enum,
    joined_at timestamp without time zone DEFAULT now(),
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    owner_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    deleted_at timestamp without time zone,
    status character varying(20) DEFAULT 'active'::character varying,
    start_date date,
    end_date date,
    CONSTRAINT projects_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying, 'deleted'::character varying])::text[])))
);


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    id integer NOT NULL,
    role character varying(50) NOT NULL,
    permission_id integer NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: role_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.role_permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: role_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.role_permissions_id_seq OWNED BY public.role_permissions.id;


--
-- Name: subtasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subtasks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    sort_order integer DEFAULT 0 NOT NULL,
    completed boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tags (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(50) NOT NULL,
    description text,
    color character varying(7) DEFAULT '#3B82F6'::character varying NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: task_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_categories (
    task_id uuid NOT NULL,
    category_id uuid NOT NULL
);


--
-- Name: task_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_dependencies (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    depends_on_task_id uuid NOT NULL,
    dependency_type character varying(20) DEFAULT 'blocking'::character varying NOT NULL,
    is_blocking boolean DEFAULT true NOT NULL,
    auto_resolve boolean DEFAULT false NOT NULL,
    resolve_after_hours integer,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE task_dependencies; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.task_dependencies IS '任务依赖关系表';


--
-- Name: COLUMN task_dependencies.dependency_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_dependencies.dependency_type IS '依赖类型：finish_to_start-完成-开始（默认），start_to_start-开始-开始，start_to_finish-开始-完成，finish_to_finish-完成-完成';


--
-- Name: COLUMN task_dependencies.resolve_after_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_dependencies.resolve_after_hours IS '延迟时间（小时）';


--
-- Name: tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    title character varying NOT NULL,
    description text,
    status public.tasks_status_enum DEFAULT 'todo'::public.tasks_status_enum NOT NULL,
    priority public.tasks_priority_enum DEFAULT 'medium'::public.tasks_priority_enum NOT NULL,
    progress integer DEFAULT 0 NOT NULL,
    due_date timestamp without time zone,
    assignee_id uuid,
    parent_id character varying,
    metadata jsonb,
    version integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    is_blocked boolean DEFAULT false,
    blocked_reason text,
    template_id uuid,
    creator_id uuid,
    started_at timestamp without time zone,
    level integer DEFAULT 1,
    path character varying(1000),
    is_leaf boolean DEFAULT true,
    project_id uuid,
    CONSTRAINT tasks_level_check CHECK (((level >= 1) AND (level <= 5)))
);


--
-- Name: COLUMN tasks.parent_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tasks.parent_id IS '父任务ID（NULL表示根任务）';


--
-- Name: COLUMN tasks.level; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tasks.level IS '任务层级（1-5级）';


--
-- Name: COLUMN tasks.path; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tasks.path IS '任务路径（如：/uuid1/uuid2/uuid3）';


--
-- Name: COLUMN tasks.is_leaf; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tasks.is_leaf IS '是否叶子节点（无子任务）';


--
-- Name: task_stats_view; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW public.task_stats_view AS
 SELECT date(tasks.created_at) AS date,
    count(*) AS total_tasks,
    count(*) FILTER (WHERE (tasks.status = 'todo'::public.tasks_status_enum)) AS pending_tasks,
    count(*) FILTER (WHERE (tasks.status = 'in_progress'::public.tasks_status_enum)) AS in_progress_tasks,
    count(*) FILTER (WHERE (tasks.status = 'done'::public.tasks_status_enum)) AS completed_tasks,
    count(*) FILTER (WHERE (tasks.status = ANY (ARRAY['review'::public.tasks_status_enum, 'done'::public.tasks_status_enum]))) AS accepted_tasks,
    count(*) FILTER (WHERE (tasks.status = 'blocked'::public.tasks_status_enum)) AS rejected_tasks,
    count(*) FILTER (WHERE ((tasks.status <> ALL (ARRAY['done'::public.tasks_status_enum, 'blocked'::public.tasks_status_enum])) AND (tasks.due_date < now()))) AS overdue_tasks,
    count(*) FILTER (WHERE (tasks.priority = 'low'::public.tasks_priority_enum)) AS low_priority_tasks,
    count(*) FILTER (WHERE (tasks.priority = 'medium'::public.tasks_priority_enum)) AS medium_priority_tasks,
    count(*) FILTER (WHERE (tasks.priority = 'high'::public.tasks_priority_enum)) AS high_priority_tasks,
    count(*) FILTER (WHERE (tasks.priority = 'urgent'::public.tasks_priority_enum)) AS urgent_priority_tasks,
    round((((count(*) FILTER (WHERE (tasks.status = 'done'::public.tasks_status_enum)))::numeric / (NULLIF(count(*), 0))::numeric) * (100)::numeric), 2) AS completion_rate
   FROM public.tasks
  WHERE ((tasks.deleted_at IS NULL) AND (tasks.parent_id IS NULL))
  GROUP BY (date(tasks.created_at))
  WITH NO DATA;


--
-- Name: MATERIALIZED VIEW task_stats_view; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON MATERIALIZED VIEW public.task_stats_view IS '任务统计物化视图（按日统计）';


--
-- Name: task_status_histories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_status_histories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    old_status public.tasks_status_enum NOT NULL,
    new_status public.tasks_status_enum NOT NULL,
    changed_by text,
    changed_by_type public.task_status_history_changed_by_type_enum NOT NULL,
    reason text,
    changed_at timestamp without time zone NOT NULL,
    changer_name text,
    changer_id text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: task_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_tags (
    task_id uuid NOT NULL,
    tag_id uuid NOT NULL
);


--
-- Name: task_templates; Type: TABLE; Schema: public; Owner: -
--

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


--
-- Name: TABLE task_templates; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.task_templates IS '任务模板表 - V4.0新增';


--
-- Name: COLUMN task_templates.id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.id IS '模板ID';


--
-- Name: COLUMN task_templates.name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.name IS '模板名称';


--
-- Name: COLUMN task_templates.description; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.description IS '模板描述';


--
-- Name: COLUMN task_templates.category; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.category IS '模板分类';


--
-- Name: COLUMN task_templates.created_by; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.created_by IS '创建者ID';


--
-- Name: COLUMN task_templates.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.created_at IS '创建时间';


--
-- Name: COLUMN task_templates.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.updated_at IS '更新时间';


--
-- Name: COLUMN task_templates.deleted_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.task_templates.deleted_at IS '软删除时间';


--
-- Name: user_operation_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_operation_logs (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    operation character varying(50) NOT NULL,
    resource_type character varying(50),
    resource_id character varying(100),
    description text,
    ip_address character varying(50),
    user_agent text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: user_operation_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_operation_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_operation_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_operation_logs_id_seq OWNED BY public.user_operation_logs.id;


--
-- Name: user_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_preferences (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    theme character varying(20) DEFAULT 'light'::character varying NOT NULL,
    language character varying(10) DEFAULT 'zh-CN'::character varying NOT NULL,
    notifications jsonb DEFAULT '{"email": true, "browser": true}'::jsonb NOT NULL,
    dashboard jsonb DEFAULT '{"default_view": "list"}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: user_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_preferences_id_seq OWNED BY public.user_preferences.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying NOT NULL,
    password character varying NOT NULL,
    display_name character varying NOT NULL,
    avatar_url character varying,
    role character varying DEFAULT 'user'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    feishu_open_id character varying(255),
    username character varying(100) NOT NULL,
    phone character varying(50),
    department character varying(100),
    "position" character varying(100),
    bio text,
    preferences jsonb DEFAULT '{}'::jsonb,
    last_login_at timestamp without time zone,
    login_count integer DEFAULT 0
);


--
-- Name: votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.votes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    user_id uuid NOT NULL,
    vote_type character varying(10) DEFAULT 'upvote'::character varying NOT NULL,
    voted_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_vote_type CHECK (((vote_type)::text = ANY ((ARRAY['upvote'::character varying, 'downvote'::character varying])::text[])))
);


--
-- Name: migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations ALTER COLUMN id SET DEFAULT nextval('public.migrations_id_seq'::regclass);


--
-- Name: permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions ALTER COLUMN id SET DEFAULT nextval('public.permissions_id_seq'::regclass);


--
-- Name: role_permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions ALTER COLUMN id SET DEFAULT nextval('public.role_permissions_id_seq'::regclass);


--
-- Name: user_operation_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_operation_logs ALTER COLUMN id SET DEFAULT nextval('public.user_operation_logs_id_seq'::regclass);


--
-- Name: user_preferences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences ALTER COLUMN id SET DEFAULT nextval('public.user_preferences_id_seq'::regclass);


--
-- Name: subtasks PK_035c1c153f0239ecc95be448d96; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subtasks
    ADD CONSTRAINT "PK_035c1c153f0239ecc95be448d96" PRIMARY KEY (id);


--
-- Name: categories PK_24dbc6126a28ff948da33e97d3b; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "PK_24dbc6126a28ff948da33e97d3b" PRIMARY KEY (id);


--
-- Name: task_categories PK_6102b120e4b7cace4607e857094; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_categories
    ADD CONSTRAINT "PK_6102b120e4b7cace4607e857094" PRIMARY KEY (task_id, category_id);


--
-- Name: comment_histories PK_66694ef796b7c370b325e361395; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_histories
    ADD CONSTRAINT "PK_66694ef796b7c370b325e361395" PRIMARY KEY (id);


--
-- Name: role_permissions PK_84059017c90bfcb701b8fa42297; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT "PK_84059017c90bfcb701b8fa42297" PRIMARY KEY (id);


--
-- Name: user_operation_logs PK_85ffa7915a81ad5d5287789a6a1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_operation_logs
    ADD CONSTRAINT "PK_85ffa7915a81ad5d5287789a6a1" PRIMARY KEY (id);


--
-- Name: comments PK_8bf68bc960f2b69e818bdb90dcb; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "PK_8bf68bc960f2b69e818bdb90dcb" PRIMARY KEY (id);


--
-- Name: migrations PK_8c82d7f526340ab734260ea46be; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations
    ADD CONSTRAINT "PK_8c82d7f526340ab734260ea46be" PRIMARY KEY (id);


--
-- Name: tasks PK_8d12ff38fcc62aaba2cab748772; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT "PK_8d12ff38fcc62aaba2cab748772" PRIMARY KEY (id);


--
-- Name: permissions PK_920331560282b8bd21bb02290df; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT "PK_920331560282b8bd21bb02290df" PRIMARY KEY (id);


--
-- Name: comment_mentions PK_96cd7c00d35e056fcebb7725e02; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT "PK_96cd7c00d35e056fcebb7725e02" PRIMARY KEY (id);


--
-- Name: agents PK_9c653f28ae19c5884d5baf6a1d9; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT "PK_9c653f28ae19c5884d5baf6a1d9" PRIMARY KEY (id);


--
-- Name: agent_stats PK_9c751f42056367339181f6851b9; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_stats
    ADD CONSTRAINT "PK_9c751f42056367339181f6851b9" PRIMARY KEY (id);


--
-- Name: users PK_a3ffb1c0c8416b9fc6f907b7433; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id);


--
-- Name: task_tags PK_a7354e3c3f630636f6e4a29694a; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_tags
    ADD CONSTRAINT "PK_a7354e3c3f630636f6e4a29694a" PRIMARY KEY (task_id, tag_id);


--
-- Name: task_dependencies PK_e31de0e173af595a21c4ec8e48b; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_dependencies
    ADD CONSTRAINT "PK_e31de0e173af595a21c4ec8e48b" PRIMARY KEY (id);


--
-- Name: tags PK_e7dc17249a1148a1970748eda99; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT "PK_e7dc17249a1148a1970748eda99" PRIMARY KEY (id);


--
-- Name: user_preferences PK_e8cfb5b31af61cd363a6b6d7c25; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT "PK_e8cfb5b31af61cd363a6b6d7c25" PRIMARY KEY (id);


--
-- Name: user_preferences UQ_458057fa75b66e68a275647da2e; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT "UQ_458057fa75b66e68a275647da2e" UNIQUE (user_id);


--
-- Name: permissions UQ_48ce552495d14eae9b187bb6716; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT "UQ_48ce552495d14eae9b187bb6716" UNIQUE (name);


--
-- Name: users UQ_97672ac88f789774dd47f7c8be3; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE (email);


--
-- Name: agents UQ_abd4cc922500b9e688dcef98bcc; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT "UQ_abd4cc922500b9e688dcef98bcc" UNIQUE (api_token_hash);


--
-- Name: agent_stats UQ_f1a92021ca96e9b28d3501456ff; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_stats
    ADD CONSTRAINT "UQ_f1a92021ca96e9b28d3501456ff" UNIQUE (agent_id, period_type, period_start);


--
-- Name: api_access_logs api_access_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_access_logs
    ADD CONSTRAINT api_access_logs_pkey PRIMARY KEY (id);


--
-- Name: attachments attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT attachments_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: project_members project_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_pkey PRIMARY KEY (id);


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: task_status_histories task_status_histories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_status_histories
    ADD CONSTRAINT task_status_histories_pkey PRIMARY KEY (id);


--
-- Name: task_templates task_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_templates
    ADD CONSTRAINT task_templates_pkey PRIMARY KEY (id);


--
-- Name: comment_mentions uq_comment_mentions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT uq_comment_mentions UNIQUE (comment_id, mentioned_user_id);


--
-- Name: users users_feishu_open_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_feishu_open_id_key UNIQUE (feishu_open_id);


--
-- Name: votes votes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_pkey PRIMARY KEY (id);


--
-- Name: IDX_abd4cc922500b9e688dcef98bc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_abd4cc922500b9e688dcef98bc" ON public.agents USING btree (api_token_hash);


--
-- Name: IDX_ac00d0040d177f68fd279a163b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_ac00d0040d177f68fd279a163b" ON public.agents USING btree (status);


--
-- Name: IDX_agents_token_key_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_agents_token_key_id" ON public.agents USING btree (token_key_id);


--
-- Name: IDX_f2cbb1d2070a1e8b4d71da9b23; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_f2cbb1d2070a1e8b4d71da9b23" ON public.agents USING btree (type);


--
-- Name: idx_agent_stats_agent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_stats_agent ON public.agent_stats USING btree (agent_id);


--
-- Name: idx_agent_stats_calculated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_stats_calculated ON public.agent_stats USING btree (calculated_at DESC);


--
-- Name: idx_agent_stats_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_stats_period ON public.agent_stats USING btree (period_type, period_start);


--
-- Name: idx_api_logs_agent_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_api_logs_agent_created ON public.api_access_logs USING btree (agent_id, created_at);


--
-- Name: idx_api_logs_endpoint_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_api_logs_endpoint_created ON public.api_access_logs USING btree (endpoint, created_at);


--
-- Name: idx_attachments_task_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attachments_task_created ON public.attachments USING btree (task_id, created_at);


--
-- Name: idx_comment_histories_comment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comment_histories_comment_id ON public.comment_histories USING btree (comment_id);


--
-- Name: idx_comment_histories_edited_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comment_histories_edited_at ON public.comment_histories USING btree (edited_at);


--
-- Name: idx_comment_histories_edited_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comment_histories_edited_by ON public.comment_histories USING btree (edited_by);


--
-- Name: idx_comment_mentions_comment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comment_mentions_comment_id ON public.comment_mentions USING btree (comment_id);


--
-- Name: idx_comment_mentions_mentioned_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comment_mentions_mentioned_user_id ON public.comment_mentions USING btree (mentioned_user_id);


--
-- Name: idx_comments_author_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_author_id ON public.comments USING btree (author_id);


--
-- Name: idx_comments_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_created_at ON public.comments USING btree (created_at);


--
-- Name: idx_comments_is_edited; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_is_edited ON public.comments USING btree (is_edited);


--
-- Name: idx_comments_parent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_parent_id ON public.comments USING btree (parent_id);


--
-- Name: idx_comments_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_task_id ON public.comments USING btree (task_id);


--
-- Name: idx_notifications_agent_id_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_agent_id_created_at ON public.notifications USING btree (agent_id, created_at);


--
-- Name: idx_notifications_agent_id_read; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_agent_id_read ON public.notifications USING btree (agent_id, read);


--
-- Name: idx_permissions_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_permissions_name ON public.permissions USING btree (name);


--
-- Name: idx_permissions_resource_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_permissions_resource_action ON public.permissions USING btree (resource_type, action);


--
-- Name: idx_project_members_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_project_members_project_id ON public.project_members USING btree (project_id);


--
-- Name: idx_project_members_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_project_members_unique ON public.project_members USING btree (project_id, user_id);


--
-- Name: idx_project_members_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_project_members_user_id ON public.project_members USING btree (user_id);


--
-- Name: idx_projects_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_projects_created_at ON public.projects USING btree (created_at);


--
-- Name: idx_projects_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_projects_deleted_at ON public.projects USING btree (deleted_at);


--
-- Name: idx_projects_owner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_projects_owner_id ON public.projects USING btree (owner_id);


--
-- Name: idx_projects_updated_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_projects_updated_at ON public.projects USING btree (updated_at);


--
-- Name: idx_role_permissions_composite; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_role_permissions_composite ON public.role_permissions USING btree (role, permission_id);


--
-- Name: idx_role_permissions_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_role_permissions_role ON public.role_permissions USING btree (role);


--
-- Name: idx_task_deps_depends_on; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_deps_depends_on ON public.task_dependencies USING btree (depends_on_task_id);


--
-- Name: idx_task_deps_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_deps_task ON public.task_dependencies USING btree (task_id);


--
-- Name: idx_task_deps_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_deps_type ON public.task_dependencies USING btree (dependency_type);


--
-- Name: idx_task_stats_view_date; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_task_stats_view_date ON public.task_stats_view USING btree (date);


--
-- Name: idx_task_stats_view_date_desc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_stats_view_date_desc ON public.task_stats_view USING btree (date DESC);


--
-- Name: idx_task_status_histories_task_id_changed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_status_histories_task_id_changed_at ON public.task_status_histories USING btree (task_id, changed_at);


--
-- Name: idx_task_templates_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_templates_category ON public.task_templates USING btree (category) WHERE (deleted_at IS NULL);


--
-- Name: idx_task_templates_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_templates_created_at ON public.task_templates USING btree (created_at DESC);


--
-- Name: idx_task_templates_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_templates_created_by ON public.task_templates USING btree (created_by) WHERE (deleted_at IS NULL);


--
-- Name: idx_task_templates_name_search; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_templates_name_search ON public.task_templates USING gin (to_tsvector('english'::regconfig, (name)::text));


--
-- Name: idx_tasks_level; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_level ON public.tasks USING btree (level);


--
-- Name: idx_tasks_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_parent ON public.tasks USING btree (parent_id);


--
-- Name: idx_tasks_path; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_path ON public.tasks USING btree (path);


--
-- Name: idx_tasks_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_project_id ON public.tasks USING btree (project_id);


--
-- Name: idx_tasks_template_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_template_id ON public.tasks USING btree (template_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_user_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_logs_created_at ON public.user_operation_logs USING btree (created_at);


--
-- Name: idx_user_logs_operation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_logs_operation ON public.user_operation_logs USING btree (operation);


--
-- Name: idx_user_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_logs_user_id ON public.user_operation_logs USING btree (user_id);


--
-- Name: idx_user_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_preferences_user_id ON public.user_preferences USING btree (user_id);


--
-- Name: idx_users_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_deleted_at ON public.users USING btree (deleted_at);


--
-- Name: idx_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_email ON public.users USING btree (email);


--
-- Name: idx_users_feishu_open_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_feishu_open_id ON public.users USING btree (feishu_open_id);


--
-- Name: idx_users_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_is_active ON public.users USING btree (is_active);


--
-- Name: idx_users_phone; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_phone ON public.users USING btree (phone);


--
-- Name: idx_users_username; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_users_username ON public.users USING btree (username);


--
-- Name: idx_votes_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_votes_created_at ON public.votes USING btree (created_at);


--
-- Name: idx_votes_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_votes_task_id ON public.votes USING btree (task_id);


--
-- Name: idx_votes_task_user; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_votes_task_user ON public.votes USING btree (task_id, user_id);


--
-- Name: idx_votes_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_votes_user_id ON public.votes USING btree (user_id);


--
-- Name: uq_agents_token_key_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_agents_token_key_id ON public.agents USING btree (token_key_id);


--
-- Name: tasks trigger_update_task_leaf_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trigger_update_task_leaf_status AFTER INSERT OR DELETE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.update_task_leaf_status();


--
-- Name: tasks trigger_update_task_path; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trigger_update_task_path BEFORE INSERT ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.update_task_path();


--
-- Name: comments FK_18c2493067c11f44efb35ca0e03; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_18c2493067c11f44efb35ca0e03" FOREIGN KEY (task_id) REFERENCES public.tasks(id);


--
-- Name: task_categories FK_3d8679aec1b4057bb0109cc5873; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_categories
    ADD CONSTRAINT "FK_3d8679aec1b4057bb0109cc5873" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_tags FK_70515bc464901781ac60b82a1ea; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_tags
    ADD CONSTRAINT "FK_70515bc464901781ac60b82a1ea" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: agent_stats FK_c79040e59384ea80ca54b5d7325; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_stats
    ADD CONSTRAINT "FK_c79040e59384ea80ca54b5d7325" FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE;


--
-- Name: task_categories FK_c980a208989aa8de8a88092b4c1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_categories
    ADD CONSTRAINT "FK_c980a208989aa8de8a88092b4c1" FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE CASCADE;


--
-- Name: comments FK_e6d38899c31997c45d128a8973b; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_e6d38899c31997c45d128a8973b" FOREIGN KEY (author_id) REFERENCES public.users(id);


--
-- Name: task_tags FK_f883135d033e1541f6a81972e7d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_tags
    ADD CONSTRAINT "FK_f883135d033e1541f6a81972e7d" FOREIGN KEY (tag_id) REFERENCES public.tags(id) ON DELETE CASCADE;


--
-- Name: subtasks FK_subtasks_task_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subtasks
    ADD CONSTRAINT "FK_subtasks_task_id" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_dependencies FK_task_dependencies_depends_on_task_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_dependencies
    ADD CONSTRAINT "FK_task_dependencies_depends_on_task_id" FOREIGN KEY (depends_on_task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_dependencies FK_task_dependencies_task_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_dependencies
    ADD CONSTRAINT "FK_task_dependencies_task_id" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: comments comments_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: attachments fk_attachments_task; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT fk_attachments_task FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: comment_histories fk_comment_histories_comment_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_histories
    ADD CONSTRAINT fk_comment_histories_comment_id FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_histories fk_comment_histories_edited_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_histories
    ADD CONSTRAINT fk_comment_histories_edited_by FOREIGN KEY (edited_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: comment_mentions fk_comment_mentions_comment_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT fk_comment_mentions_comment_id FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_mentions fk_comment_mentions_mentioned_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT fk_comment_mentions_mentioned_user_id FOREIGN KEY (mentioned_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: notifications fk_notifications_agent_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT fk_notifications_agent_id FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE;


--
-- Name: project_members fk_project_members_project; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT fk_project_members_project FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: project_members fk_project_members_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT fk_project_members_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: role_permissions fk_role_permissions_permission; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT fk_role_permissions_permission FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE;


--
-- Name: task_status_histories fk_task_status_histories_task; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_status_histories
    ADD CONSTRAINT fk_task_status_histories_task FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: tasks fk_tasks_project; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT fk_tasks_project FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;


--
-- Name: task_templates fk_template_creator; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_templates
    ADD CONSTRAINT fk_template_creator FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_operation_logs fk_user_operation_logs_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_operation_logs
    ADD CONSTRAINT fk_user_operation_logs_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_preferences fk_user_preferences_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT fk_user_preferences_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: votes fk_votes_task; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT fk_votes_task FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: votes fk_votes_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT fk_votes_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_templateId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT "tasks_templateId_fkey" FOREIGN KEY (template_id) REFERENCES public.task_templates(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict UYtIgMs1U0QdSG8IyegWwNKWTZKKDrdm02Pt5UcG6fIJyVJsEc8IurzWKKQm0Yf

