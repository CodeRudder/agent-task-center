import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * D9 baseline migration (architect ruling §11, 2026-12-01):
 * Full schema bootstrap for CLEAN databases — single chain head.
 *
 * Source: ops' entity-parity schema dump (11e35d9-era, dry-run verified
 * twice against PROD-like empty DB) with migrations bookkeeping table
 * stripped (TypeORM owns it), + permissions reference data seed.
 *
 * IMPORTANT:
 * - Existing DBs (TEST 5433) must ALIGN via docs/sql/baseline-alignment.sql
 *   instead of running this file. PROD (empty at bootstrap) runs it naturally.
 * - synchronize stays false after this; all schema changes via migrations.
 */
export class BaselineFullSchema1000000000000 implements MigrationInterface {
  name = 'BaselineFullSchema1000000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--

-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--

-- Name: agents_role_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agents_role_enum AS ENUM (
    'admin_agent',
    'worker_agent',
    'readonly_agent'
);


--

-- Name: agents_status_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agents_status_enum AS ENUM (
    'ONLINE',
    'OFFLINE',
    'BUSY'
);


--

-- Name: agents_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agents_type_enum AS ENUM (
    'DEVELOPER',
    'DESIGNER',
    'QA',
    'ARCHITECT',
    'PM',
    'DEVOPS'
);


--

-- Name: notifications_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.notifications_type_enum AS ENUM (
    'task_created',
    'task_assigned',
    'task_completed',
    'task_updated',
    'system_message',
    'agent_message',
    'comment_added',
    'comment_mention',
    'comment_reply'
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

-- Name: task_dependencies_dependency_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.task_dependencies_dependency_type_enum AS ENUM (
    'blocking',
    'related',
    'sequential'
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

-- Name: votes_vote_type_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.votes_vote_type_enum AS ENUM (
    'upvote',
    'downvote'
);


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
    avg_completion_time_hours numeric(10,2) DEFAULT '0'::numeric NOT NULL,
    on_time_rate numeric(5,2) DEFAULT '0'::numeric NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    calculated_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    period_type character varying NOT NULL
);


--

-- Name: agents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agents (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    type public.agents_type_enum NOT NULL,
    status public.agents_status_enum DEFAULT 'OFFLINE'::public.agents_status_enum NOT NULL,
    max_concurrent_tasks integer DEFAULT 5 NOT NULL,
    api_token_hash character varying(255),
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    name character varying(100) NOT NULL,
    api_token_expires_at timestamp without time zone,
    last_api_access_at timestamp without time zone,
    token_key_id character varying(16),
    role public.agents_role_enum DEFAULT 'worker_agent'::public.agents_role_enum NOT NULL
);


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
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attachments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    uploader_agent_id character varying NOT NULL,
    filename character varying NOT NULL,
    mime_type character varying NOT NULL,
    size_bytes integer NOT NULL,
    storage_path character varying NOT NULL,
    checksum_sha256 character varying(64) NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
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
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: comment_histories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_histories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    comment_id uuid NOT NULL,
    content text NOT NULL,
    edited_by uuid NOT NULL,
    edited_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: comment_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_mentions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    comment_id uuid NOT NULL,
    mentioned_user_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    content text NOT NULL,
    task_id uuid NOT NULL,
    author_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    parent_id uuid,
    deleted_at timestamp without time zone,
    is_edited boolean DEFAULT false NOT NULL
);


--

-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    content text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    recipient_id uuid NOT NULL,
    sender_id uuid,
    related_task_id uuid,
    related_comment_id uuid,
    is_read boolean DEFAULT false NOT NULL,
    read_at timestamp without time zone,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    type public.notifications_type_enum NOT NULL,
    title character varying(200) NOT NULL
);


--

-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id integer NOT NULL,
    name character varying NOT NULL,
    description text,
    resource_type character varying,
    action character varying,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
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
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role public.project_member_role_enum DEFAULT 'member'::public.project_member_role_enum NOT NULL,
    joined_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying NOT NULL,
    description text,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    start_date date,
    end_date date,
    owner_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone
);


--

-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    id integer NOT NULL,
    role character varying NOT NULL,
    permission_id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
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
    title character varying NOT NULL,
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
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: task_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_dependencies (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    depends_on_task_id uuid NOT NULL,
    dependency_type public.task_dependencies_dependency_type_enum DEFAULT 'blocking'::public.task_dependencies_dependency_type_enum NOT NULL,
    is_blocking boolean DEFAULT true NOT NULL,
    auto_resolve boolean DEFAULT false NOT NULL,
    resolve_after_hours integer,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: task_status_histories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_status_histories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    old_status public.tasks_status_enum NOT NULL,
    new_status public.tasks_status_enum NOT NULL,
    changed_by text,
    changed_by_type public.task_status_history_changed_by_type_enum NOT NULL,
    reason text,
    changed_at timestamp without time zone NOT NULL,
    changer_name text,
    changer_id text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--

-- Name: task_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    description text,
    created_by uuid NOT NULL,
    tags jsonb,
    default_priority character varying DEFAULT 'medium'::character varying NOT NULL,
    default_title text,
    default_description text,
    default_metadata jsonb,
    estimated_minutes integer DEFAULT 0 NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    name character varying NOT NULL,
    category character varying DEFAULT 'general'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone
);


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
    metadata jsonb,
    version integer NOT NULL,
    parent_id uuid,
    due_date timestamp without time zone,
    assignee_id uuid,
    project_id uuid,
    template_id character varying,
    started_at timestamp without time zone,
    blocked_at timestamp without time zone,
    block_reason text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    creator_id character varying NOT NULL
);


--

-- Name: tasks_categories_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks_categories_categories (
    "tasksId" uuid NOT NULL,
    "categoriesId" uuid NOT NULL
);


--

-- Name: tasks_tags_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks_tags_tags (
    "tasksId" uuid NOT NULL,
    "tagsId" uuid NOT NULL
);


--

-- Name: user_operation_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_operation_logs (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    operation character varying NOT NULL,
    resource_type character varying,
    resource_id character varying,
    description text,
    ip_address character varying,
    user_agent text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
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
    theme character varying DEFAULT 'light'::character varying NOT NULL,
    language character varying DEFAULT 'zh-CN'::character varying NOT NULL,
    notifications jsonb DEFAULT '{"email": true, "browser": true}'::jsonb NOT NULL,
    dashboard jsonb DEFAULT '{"default_view": "list"}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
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
    role character varying DEFAULT 'user'::character varying NOT NULL,
    display_name character varying NOT NULL,
    avatar_url character varying,
    feishu_open_id character varying,
    is_active boolean DEFAULT true NOT NULL,
    phone character varying,
    department character varying,
    "position" character varying,
    bio text,
    preferences jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_login_at timestamp without time zone,
    login_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone,
    username character varying NOT NULL
);


--

-- Name: votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.votes (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    task_id uuid NOT NULL,
    user_id uuid NOT NULL,
    vote_type public.votes_vote_type_enum DEFAULT 'upvote'::public.votes_vote_type_enum NOT NULL,
    voted_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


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

-- Name: task_status_histories PK_04c70b52abc697e3c6887ba98b1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_status_histories
    ADD CONSTRAINT "PK_04c70b52abc697e3c6887ba98b1" PRIMARY KEY (id);


--

-- Name: project_members PK_0b2f46f804be4aea9234c78bcc9; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT "PK_0b2f46f804be4aea9234c78bcc9" PRIMARY KEY (id);


--

-- Name: api_access_logs PK_175901cb45dc8f64a399de47ab3; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_access_logs
    ADD CONSTRAINT "PK_175901cb45dc8f64a399de47ab3" PRIMARY KEY (id);


--

-- Name: categories PK_24dbc6126a28ff948da33e97d3b; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "PK_24dbc6126a28ff948da33e97d3b" PRIMARY KEY (id);


--

-- Name: attachments PK_5e1f050bcff31e3084a1d662412; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT "PK_5e1f050bcff31e3084a1d662412" PRIMARY KEY (id);


--

-- Name: projects PK_6271df0a7aed1d6c0691ce6ac50; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY (id);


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

-- Name: tasks_categories_categories PK_89693dc95e71fbd9e0ee46f2728; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_categories_categories
    ADD CONSTRAINT "PK_89693dc95e71fbd9e0ee46f2728" PRIMARY KEY ("tasksId", "categoriesId");


--

-- Name: comments PK_8bf68bc960f2b69e818bdb90dcb; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "PK_8bf68bc960f2b69e818bdb90dcb" PRIMARY KEY (id);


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

-- Name: tasks_tags_tags PK_e2c842b1d58e16e3e4ab1b8cbba; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_tags_tags
    ADD CONSTRAINT "PK_e2c842b1d58e16e3e4ab1b8cbba" PRIMARY KEY ("tasksId", "tagsId");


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

-- Name: votes PK_f3d9fd4a0af865152c3f59db8ff; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT "PK_f3d9fd4a0af865152c3f59db8ff" PRIMARY KEY (id);


--

-- Name: agents UQ_07b4ea7fec213e67c279c26ff60; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT "UQ_07b4ea7fec213e67c279c26ff60" UNIQUE (token_key_id);


--

-- Name: comment_mentions UQ_095eec4c6c7baf4788725451d55; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT "UQ_095eec4c6c7baf4788725451d55" UNIQUE (comment_id, mentioned_user_id);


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

-- Name: users UQ_fe0bb3f6520ee0469504521e710; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_fe0bb3f6520ee0469504521e710" UNIQUE (username);


--

-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--

-- Name: task_templates task_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_templates
    ADD CONSTRAINT task_templates_pkey PRIMARY KEY (id);


--

-- Name: IDX_0143bb0c1adfbd26fdf472f4a7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_0143bb0c1adfbd26fdf472f4a7" ON public.comment_histories USING btree (comment_id);


--

-- Name: IDX_0266b39213d39be42b60b6a4a5; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_0266b39213d39be42b60b6a4a5" ON public.notifications USING btree (recipient_id, is_read);


--

-- Name: IDX_02edb0ba1ef4287a15bc4c271e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_02edb0ba1ef4287a15bc4c271e" ON public.tasks USING btree (updated_at);


--

-- Name: IDX_02fdc2012a992ce2958fcaae47; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_02fdc2012a992ce2958fcaae47" ON public.agents USING btree (api_token_hash);


--

-- Name: IDX_0335be897cdf4e751c5b22c6d7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_0335be897cdf4e751c5b22c6d7" ON public.task_templates USING btree (name);


--

-- Name: IDX_07b4ea7fec213e67c279c26ff6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_07b4ea7fec213e67c279c26ff6" ON public.agents USING btree (token_key_id);


--

-- Name: IDX_113443569769e645faf3dd65f8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_113443569769e645faf3dd65f8" ON public.tasks_categories_categories USING btree ("tasksId");


--

-- Name: IDX_1758a7732ded2079a3758f849f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_1758a7732ded2079a3758f849f" ON public.tasks_categories_categories USING btree ("categoriesId");


--

-- Name: IDX_18c2493067c11f44efb35ca0e0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_18c2493067c11f44efb35ca0e0" ON public.comments USING btree (task_id);


--

-- Name: IDX_20c7aea6112bef71528210f631; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_20c7aea6112bef71528210f631" ON public.users USING btree (is_active);


--

-- Name: IDX_301eb04c3ee67cb2ab9cb2ab7b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_301eb04c3ee67cb2ab9cb2ab7b" ON public.projects USING btree (created_at);


--

-- Name: IDX_45fa39d17c258987d38ddd722b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_45fa39d17c258987d38ddd722b" ON public.api_access_logs USING btree (endpoint, created_at);


--

-- Name: IDX_487b9dbbb81b479e49f87c2f0d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_487b9dbbb81b479e49f87c2f0d" ON public.comment_histories USING btree (edited_by);


--

-- Name: IDX_6086c8dafbae729a930c04d865; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_6086c8dafbae729a930c04d865" ON public.tasks USING btree (status);


--

-- Name: IDX_6537bb6e9e285b6a8d2ef8971a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_6537bb6e9e285b6a8d2ef8971a" ON public.api_access_logs USING btree (agent_id, created_at);


--

-- Name: IDX_68d6a27df9f5cc119cac1df190; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_68d6a27df9f5cc119cac1df190" ON public.tasks USING btree (deleted_at);


--

-- Name: IDX_707cfc415c7c12d38dfc2ec8eb; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_707cfc415c7c12d38dfc2ec8eb" ON public.tasks USING btree (due_date);


--

-- Name: IDX_710886091b003788de4a03be38; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_710886091b003788de4a03be38" ON public.task_templates USING btree (created_by);


--

-- Name: IDX_7651ca897cee989aaef9cdf25d; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_7651ca897cee989aaef9cdf25d" ON public.votes USING btree (task_id, user_id);


--

-- Name: IDX_77ee7b06d6f802000c0846f3a5; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_77ee7b06d6f802000c0846f3a5" ON public.notifications USING btree (created_at);


--

-- Name: IDX_791bc3e522e77386d2186ec760; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_791bc3e522e77386d2186ec760" ON public.tasks_tags_tags USING btree ("tasksId");


--

-- Name: IDX_855d484825b715c545349212c7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_855d484825b715c545349212c7" ON public.tasks USING btree (assignee_id);


--

-- Name: IDX_8e7c9a36c0ac867b543c6509aa; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_8e7c9a36c0ac867b543c6509aa" ON public.comments USING btree (created_at);


--

-- Name: IDX_8f2ff7a27728781da1a1f944f7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_8f2ff7a27728781da1a1f944f7" ON public.tasks_tags_tags USING btree ("tagsId");


--

-- Name: IDX_97672ac88f789774dd47f7c8be; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_97672ac88f789774dd47f7c8be" ON public.users USING btree (email);


--

-- Name: IDX_9ac3fac766fa09176e5c53e4d3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_9ac3fac766fa09176e5c53e4d3" ON public.comment_mentions USING btree (comment_id);


--

-- Name: IDX_9eecdb5b1ed8c7c2a1b392c28d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_9eecdb5b1ed8c7c2a1b392c28d" ON public.tasks USING btree (project_id);


--

-- Name: IDX_a18544652ed76ec9ba2f1347c9; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_a18544652ed76ec9ba2f1347c9" ON public.comments USING btree (is_edited);


--

-- Name: IDX_ac00d0040d177f68fd279a163b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_ac00d0040d177f68fd279a163b" ON public.agents USING btree (status);


--

-- Name: IDX_b03c99063a4eaf084f069a4d5a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_b03c99063a4eaf084f069a4d5a" ON public.tasks USING btree (parent_id);


--

-- Name: IDX_b136115d2232987ecb30bf5782; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_b136115d2232987ecb30bf5782" ON public.comment_histories USING btree (edited_at);


--

-- Name: IDX_b1bd2fbf5d0ef67319c91acb5c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_b1bd2fbf5d0ef67319c91acb5c" ON public.projects USING btree (owner_id);


--

-- Name: IDX_b3f491d3a3f986106d281d8eb4; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_b3f491d3a3f986106d281d8eb4" ON public.project_members USING btree (project_id, user_id);


--

-- Name: IDX_b5729113570c20c7e214cf3f58; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_b5729113570c20c7e214cf3f58" ON public.project_members USING btree (project_id);


--

-- Name: IDX_b9317874583ab06dcdd7a34c5b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_b9317874583ab06dcdd7a34c5b" ON public.projects USING btree (updated_at);


--

-- Name: IDX_ba30d858a1b9fe7f44bf42efb5; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_ba30d858a1b9fe7f44bf42efb5" ON public.comment_mentions USING btree (mentioned_user_id);


--

-- Name: IDX_bd213ab7fa55f02309c5f23bbc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_bd213ab7fa55f02309c5f23bbc" ON public.tasks USING btree (priority);


--

-- Name: IDX_bde925a54d07ea729b91c404b0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_bde925a54d07ea729b91c404b0" ON public.task_templates USING btree (category);


--

-- Name: IDX_c61d87847b9a02485b0ab6743b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_c61d87847b9a02485b0ab6743b" ON public.tasks USING btree (assignee_id, updated_at);


--

-- Name: IDX_d6f93329801a93536da4241e38; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_d6f93329801a93536da4241e38" ON public.comments USING btree (parent_id);


--

-- Name: IDX_e6d38899c31997c45d128a8973; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_e6d38899c31997c45d128a8973" ON public.comments USING btree (author_id);


--

-- Name: IDX_e89aae80e010c2faa72e6a49ce; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_e89aae80e010c2faa72e6a49ce" ON public.project_members USING btree (user_id);


--

-- Name: IDX_e961126f5749822648e0e5bd78; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_e961126f5749822648e0e5bd78" ON public.task_status_histories USING btree (task_id, changed_at);


--

-- Name: IDX_f1a92021ca96e9b28d3501456f; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_f1a92021ca96e9b28d3501456f" ON public.agent_stats USING btree (agent_id, period_type, period_start);


--

-- Name: IDX_f2cbb1d2070a1e8b4d71da9b23; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_f2cbb1d2070a1e8b4d71da9b23" ON public.agents USING btree (type);


--

-- Name: IDX_f4cb489461bc751498a2885235; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_f4cb489461bc751498a2885235" ON public.tasks USING btree (creator_id);


--

-- Name: IDX_fad63e5a43c342bec17f1d796e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_fad63e5a43c342bec17f1d796e" ON public.users USING btree (feishu_open_id);


--

-- Name: IDX_fe0bb3f6520ee0469504521e71; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_fe0bb3f6520ee0469504521e71" ON public.users USING btree (username);


--

-- Name: idx_attachments_task_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attachments_task_created ON public.attachments USING btree (task_id, created_at);


--

-- Name: idx_permissions_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_permissions_name ON public.permissions USING btree (name);


--

-- Name: idx_permissions_resource_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_permissions_resource_action ON public.permissions USING btree (resource_type, action);


--

-- Name: idx_role_permissions_composite; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_role_permissions_composite ON public.role_permissions USING btree (role, permission_id);


--

-- Name: idx_role_permissions_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_role_permissions_role ON public.role_permissions USING btree (role);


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

-- Name: comment_histories FK_0143bb0c1adfbd26fdf472f4a77; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_histories
    ADD CONSTRAINT "FK_0143bb0c1adfbd26fdf472f4a77" FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--

-- Name: tasks_categories_categories FK_113443569769e645faf3dd65f8c; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_categories_categories
    ADD CONSTRAINT "FK_113443569769e645faf3dd65f8c" FOREIGN KEY ("tasksId") REFERENCES public.tasks(id) ON UPDATE CASCADE ON DELETE CASCADE;


--

-- Name: role_permissions FK_17022daf3f885f7d35423e9971e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT "FK_17022daf3f885f7d35423e9971e" FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE;


--

-- Name: tasks_categories_categories FK_1758a7732ded2079a3758f849f9; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_categories_categories
    ADD CONSTRAINT "FK_1758a7732ded2079a3758f849f9" FOREIGN KEY ("categoriesId") REFERENCES public.categories(id);


--

-- Name: comments FK_18c2493067c11f44efb35ca0e03; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_18c2493067c11f44efb35ca0e03" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--

-- Name: task_status_histories FK_1a50158080901791507c7f6b1b3; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_status_histories
    ADD CONSTRAINT "FK_1a50158080901791507c7f6b1b3" FOREIGN KEY (task_id) REFERENCES public.tasks(id);


--

-- Name: task_dependencies FK_1ae6688b1bd90fffe857f4cb707; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_dependencies
    ADD CONSTRAINT "FK_1ae6688b1bd90fffe857f4cb707" FOREIGN KEY (task_id) REFERENCES public.tasks(id);


--

-- Name: task_dependencies FK_26dedda08faccdb95aff99e112e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_dependencies
    ADD CONSTRAINT "FK_26dedda08faccdb95aff99e112e" FOREIGN KEY (depends_on_task_id) REFERENCES public.tasks(id);


--

-- Name: votes FK_27be2cab62274f6876ad6a31641; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT "FK_27be2cab62274f6876ad6a31641" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--

-- Name: notifications FK_4140c8b09ff58165daffbefbd7e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "FK_4140c8b09ff58165daffbefbd7e" FOREIGN KEY (sender_id) REFERENCES public.agents(id);


--

-- Name: user_preferences FK_458057fa75b66e68a275647da2e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT "FK_458057fa75b66e68a275647da2e" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--

-- Name: comment_histories FK_487b9dbbb81b479e49f87c2f0df; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_histories
    ADD CONSTRAINT "FK_487b9dbbb81b479e49f87c2f0df" FOREIGN KEY (edited_by) REFERENCES public.users(id) ON DELETE CASCADE;


--

-- Name: subtasks FK_4f5962cd050efba5fcc6a5d86d6; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subtasks
    ADD CONSTRAINT "FK_4f5962cd050efba5fcc6a5d86d6" FOREIGN KEY (task_id) REFERENCES public.tasks(id);


--

-- Name: notifications FK_5332a4daa46fd3f4e6625dd275d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "FK_5332a4daa46fd3f4e6625dd275d" FOREIGN KEY (recipient_id) REFERENCES public.agents(id);


--

-- Name: votes FK_54073461f18f675bf1b4e258b4b; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT "FK_54073461f18f675bf1b4e258b4b" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--

-- Name: task_templates FK_710886091b003788de4a03be383; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_templates
    ADD CONSTRAINT "FK_710886091b003788de4a03be383" FOREIGN KEY (created_by) REFERENCES public.users(id);


--

-- Name: notifications FK_7561ba318331eeccb5ce889acb9; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "FK_7561ba318331eeccb5ce889acb9" FOREIGN KEY (related_comment_id) REFERENCES public.comments(id);


--

-- Name: tasks_tags_tags FK_791bc3e522e77386d2186ec7604; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_tags_tags
    ADD CONSTRAINT "FK_791bc3e522e77386d2186ec7604" FOREIGN KEY ("tasksId") REFERENCES public.tasks(id) ON UPDATE CASCADE ON DELETE CASCADE;


--

-- Name: tasks FK_855d484825b715c545349212c7f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT "FK_855d484825b715c545349212c7f" FOREIGN KEY (assignee_id) REFERENCES public.users(id);


--

-- Name: tasks_tags_tags FK_8f2ff7a27728781da1a1f944f78; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks_tags_tags
    ADD CONSTRAINT "FK_8f2ff7a27728781da1a1f944f78" FOREIGN KEY ("tagsId") REFERENCES public.tags(id);


--

-- Name: comment_mentions FK_9ac3fac766fa09176e5c53e4d3f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT "FK_9ac3fac766fa09176e5c53e4d3f" FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--

-- Name: tasks FK_9eecdb5b1ed8c7c2a1b392c28d4; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT "FK_9eecdb5b1ed8c7c2a1b392c28d4" FOREIGN KEY (project_id) REFERENCES public.projects(id);


--

-- Name: tasks FK_b03c99063a4eaf084f069a4d5a7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT "FK_b03c99063a4eaf084f069a4d5a7" FOREIGN KEY (parent_id) REFERENCES public.tasks(id);


--

-- Name: projects FK_b1bd2fbf5d0ef67319c91acb5cf; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT "FK_b1bd2fbf5d0ef67319c91acb5cf" FOREIGN KEY (owner_id) REFERENCES public.users(id);


--

-- Name: project_members FK_b5729113570c20c7e214cf3f58d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT "FK_b5729113570c20c7e214cf3f58d" FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;


--

-- Name: comment_mentions FK_ba30d858a1b9fe7f44bf42efb5a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT "FK_ba30d858a1b9fe7f44bf42efb5a" FOREIGN KEY (mentioned_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--

-- Name: notifications FK_c20d7d32d57fb098afde8be7701; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "FK_c20d7d32d57fb098afde8be7701" FOREIGN KEY (related_task_id) REFERENCES public.tasks(id);


--

-- Name: agent_stats FK_c79040e59384ea80ca54b5d7325; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_stats
    ADD CONSTRAINT "FK_c79040e59384ea80ca54b5d7325" FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE;


--

-- Name: user_operation_logs FK_c87cfaf333cf92827f640e6787e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_operation_logs
    ADD CONSTRAINT "FK_c87cfaf333cf92827f640e6787e" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--

-- Name: comments FK_d6f93329801a93536da4241e386; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_d6f93329801a93536da4241e386" FOREIGN KEY (parent_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--

-- Name: attachments FK_e62fd181b97caa6b150b09220b1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT "FK_e62fd181b97caa6b150b09220b1" FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--

-- Name: comments FK_e6d38899c31997c45d128a8973b; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_e6d38899c31997c45d128a8973b" FOREIGN KEY (author_id) REFERENCES public.users(id);


--

-- Name: project_members FK_e89aae80e010c2faa72e6a49ce8; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT "FK_e89aae80e010c2faa72e6a49ce8" FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- PostgreSQL database dump complete
--

--
-- Reference data: default permissions (app guards require these; from V5.6 chain)
--
INSERT INTO permissions (name, description, resource_type, action) VALUES
('task:create', '创建任务', 'task', 'create'),
('task:read', '查看任务', 'task', 'read'),
('task:update', '更新任务', 'task', 'update'),
('task:delete', '删除任务', 'task', 'delete'),
('user:create', '创建用户', 'user', 'create'),
('user:read', '查看用户', 'user', 'read'),
('user:update', '更新用户', 'user', 'update'),
('user:delete', '删除用户', 'user', 'delete'),
('permission:manage', '管理权限', 'permission', 'manage'),
('notification:push', '推送通知', 'notification', 'push')
ON CONFLICT (name) DO NOTHING;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Baseline down = full reset (destructive by definition)
    await queryRunner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
}
