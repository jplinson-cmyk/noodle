-- The tables of Noodle 1, without those that only its framework used. The database of an existing site already has them.

CREATE TABLE activities (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    section_id bigint NOT NULL,
    type varchar(40) NOT NULL,
    title varchar(200) NOT NULL,
    intro text,
    "position" integer NOT NULL,
    is_visible boolean DEFAULT true NOT NULL,
    opens_at timestamp(0),
    due_at timestamp(0),
    closes_at timestamp(0),
    completion_rule varchar(20) DEFAULT 'none' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    group_mode varchar(10) DEFAULT 'none' NOT NULL,
    grouping_id bigint,
    indent smallint DEFAULT '0' NOT NULL,
    show_description boolean DEFAULT false NOT NULL,
    expected_completion_at timestamp(0),
    availability json
);

CREATE TABLE activity_completions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    completed_at timestamp(0) NOT NULL,
    set_by bigint
);

CREATE TABLE activity_outcome (
    id bigserial NOT NULL,
    outcome_id bigint NOT NULL,
    activity_id bigint NOT NULL
);

CREATE TABLE assignment_overrides (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint,
    group_id bigint,
    opens_at timestamp(0),
    due_at timestamp(0),
    closes_at timestamp(0),
    max_attempts smallint,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE assignment_participants (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    number integer NOT NULL
);

CREATE TABLE assignments (
    activity_id bigint NOT NULL,
    accepts_text boolean DEFAULT true NOT NULL,
    accepts_files boolean DEFAULT true NOT NULL,
    max_files smallint DEFAULT '5' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    remind_at timestamp(0),
    word_limit integer,
    max_file_mb smallint,
    file_types varchar(255),
    require_submit boolean DEFAULT true NOT NULL,
    require_statement boolean DEFAULT false NOT NULL,
    max_attempts smallint,
    reopen varchar(12) DEFAULT 'manual' NOT NULL,
    notify_graders boolean DEFAULT false NOT NULL,
    notify_late boolean DEFAULT false NOT NULL,
    notify_students boolean DEFAULT true NOT NULL,
    blind boolean DEFAULT false NOT NULL,
    revealed_at timestamp(0),
    workflow boolean DEFAULT false NOT NULL,
    allocation boolean DEFAULT false NOT NULL,
    hide_grader boolean DEFAULT false NOT NULL,
    feedback_comments boolean DEFAULT true NOT NULL,
    feedback_files boolean DEFAULT true NOT NULL,
    offline_worksheet boolean DEFAULT false NOT NULL,
    grading_method varchar(12) DEFAULT 'simple' NOT NULL,
    team_submission boolean DEFAULT false NOT NULL,
    team_require_group boolean DEFAULT false NOT NULL,
    team_all_submit boolean DEFAULT false NOT NULL
);

CREATE TABLE audit_events (
    id bigserial NOT NULL,
    name varchar(60) NOT NULL,
    user_id bigint,
    course_id bigint,
    subject_type varchar(255),
    subject_id bigint,
    data json,
    ip_address varchar(45),
    created_at timestamp(0) NOT NULL
);

CREATE TABLE backups (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    created_by bigint,
    path varchar(255),
    size bigint,
    status varchar(20) DEFAULT 'queued' NOT NULL,
    options json,
    error text,
    created_at timestamp(0),
    finished_at timestamp(0)
);

CREATE TABLE badge_awards (
    id bigserial NOT NULL,
    badge_id bigint NOT NULL,
    user_id bigint NOT NULL,
    awarded_by bigint,
    awarded_at timestamp(0) NOT NULL,
    is_public boolean DEFAULT true NOT NULL,
    hash varchar(40) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE badges (
    id bigserial NOT NULL,
    course_id bigint,
    name varchar(200) NOT NULL,
    description text NOT NULL,
    status varchar(10) DEFAULT 'draft' NOT NULL,
    criteria json,
    message_subject varchar(200),
    message_body text,
    created_by bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    tags json
);

CREATE TABLE blocked_users (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    blocked_id bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE book_chapters (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    title varchar(255) NOT NULL,
    body text NOT NULL,
    "position" integer NOT NULL,
    is_subchapter boolean DEFAULT false NOT NULL,
    is_hidden boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE books (
    activity_id bigint NOT NULL,
    numbering varchar(10) DEFAULT 'numbers' NOT NULL,
    custom_titles boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE calendar_events (
    id bigserial NOT NULL,
    type varchar(10) NOT NULL,
    user_id bigint NOT NULL,
    course_id bigint,
    title varchar(200) NOT NULL,
    description text,
    location varchar(200),
    starts_at timestamp(0) NOT NULL,
    ends_at timestamp(0),
    series varchar(36),
    subscription_id bigint,
    uid varchar(255),
    created_at timestamp(0),
    updated_at timestamp(0),
    group_id bigint
);

CREATE TABLE calendar_subscriptions (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    course_id bigint,
    type varchar(10) NOT NULL,
    name varchar(200) NOT NULL,
    url varchar(2048),
    interval_minutes integer DEFAULT 0 NOT NULL,
    last_synced_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE categories (
    id bigserial NOT NULL,
    parent_id bigint,
    name varchar(150) NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    visible boolean DEFAULT true NOT NULL,
    idnumber varchar(100),
    description text
);

CREATE TABLE choice_answers (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    choice_option_id bigint NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE choice_options (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    text varchar(500) NOT NULL,
    max_answers integer DEFAULT 0 NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE choices (
    activity_id bigint NOT NULL,
    layout varchar(10) DEFAULT 'vertical' NOT NULL,
    allow_update boolean DEFAULT false NOT NULL,
    multiple boolean DEFAULT false NOT NULL,
    limit_answers boolean DEFAULT false NOT NULL,
    publish varchar(10) DEFAULT 'never' NOT NULL,
    show_names boolean DEFAULT false NOT NULL,
    show_unanswered boolean DEFAULT false NOT NULL,
    include_inactive boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE cohort_members (
    id bigserial NOT NULL,
    cohort_id bigint NOT NULL,
    user_id bigint NOT NULL,
    added_by bigint,
    created_at timestamp(0)
);

CREATE TABLE cohorts (
    id bigserial NOT NULL,
    name varchar(100) NOT NULL,
    code varchar(100),
    description text,
    visible boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE contacts (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    contact_id bigint NOT NULL,
    accepted_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE conversation_members (
    id bigserial NOT NULL,
    conversation_id bigint NOT NULL,
    user_id bigint NOT NULL,
    last_read_id bigint,
    cleared_id bigint,
    is_starred boolean DEFAULT false NOT NULL,
    is_muted boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE conversations (
    id bigserial NOT NULL,
    type varchar(10) NOT NULL,
    pair_key varchar(50),
    group_id bigint,
    last_message_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE course_copies (
    id bigserial NOT NULL,
    source_id bigint NOT NULL,
    target_id bigint,
    user_id bigint NOT NULL,
    status varchar(20) DEFAULT 'queued' NOT NULL,
    settings json NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE course_user_flags (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    course_id bigint NOT NULL,
    starred boolean DEFAULT false NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    last_accessed_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE courses (
    id bigserial NOT NULL,
    category_id bigint NOT NULL,
    title varchar(200) NOT NULL,
    code varchar(50) NOT NULL,
    summary text,
    is_published boolean DEFAULT false NOT NULL,
    starts_at timestamp(0),
    ends_at timestamp(0),
    self_enrolment boolean DEFAULT false NOT NULL,
    enrolment_key text,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    group_mode varchar(10) DEFAULT 'none' NOT NULL,
    group_mode_forced boolean DEFAULT false NOT NULL,
    default_grouping_id bigint,
    id_number varchar(100),
    format varchar(20) DEFAULT 'sections' NOT NULL,
    format_options json,
    show_grades boolean DEFAULT true NOT NULL,
    show_dates boolean DEFAULT true NOT NULL,
    show_completion_conditions boolean DEFAULT true NOT NULL,
    completion_enabled boolean DEFAULT true NOT NULL,
    max_upload_mb integer,
    completion_criteria json,
    hidden_by_category boolean DEFAULT false NOT NULL
);

CREATE TABLE dashboard_blocks (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    type varchar(40) NOT NULL,
    region varchar(10) NOT NULL,
    "position" integer NOT NULL,
    config json,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE data_requests (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    requested_by bigint NOT NULL,
    handled_by bigint,
    type varchar(20) NOT NULL,
    status varchar(20) DEFAULT 'pending' NOT NULL,
    note text,
    path varchar(255),
    completed_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE discussion_stars (
    id bigserial NOT NULL,
    discussion_id bigint NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE discussion_subscriptions (
    id bigserial NOT NULL,
    discussion_id bigint NOT NULL,
    user_id bigint NOT NULL,
    is_subscribed boolean NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE discussions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    title varchar(200) NOT NULL,
    is_pinned boolean DEFAULT false NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    last_post_at timestamp(0) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    unlocked_at timestamp(0),
    display_from timestamp(0),
    display_until timestamp(0),
    group_id bigint
);

CREATE TABLE enrolment_methods (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    type varchar(10) NOT NULL,
    name varchar(150),
    enabled boolean DEFAULT true NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    settings text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE enrolments (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    user_id bigint NOT NULL,
    role varchar(20) NOT NULL,
    ended_at timestamp(0),
    completed_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0),
    status varchar(10) DEFAULT 'active' NOT NULL,
    starts_at timestamp(0),
    ends_at timestamp(0),
    last_accessed_at timestamp(0),
    method varchar(10) DEFAULT 'manual' NOT NULL,
    method_enabled boolean DEFAULT true NOT NULL,
    expiry_warned_at timestamp(0),
    method_id bigint,
    enrolled_by bigint,
    self_completed_at timestamp(0),
    completed_activity_ids json
);

CREATE TABLE feedback_answers (
    id bigserial NOT NULL,
    feedback_response_id bigint NOT NULL,
    feedback_item_id bigint NOT NULL,
    value json
);

CREATE TABLE feedback_items (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    type varchar(20) NOT NULL,
    prompt text NOT NULL,
    label varchar(50),
    is_required boolean DEFAULT false NOT NULL,
    options json,
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE feedback_respondents (
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL
);

CREATE TABLE feedback_responses (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint,
    number integer NOT NULL,
    submitted_at timestamp(0) NOT NULL
);

CREATE TABLE feedback_templates (
    id bigserial NOT NULL,
    course_id bigint,
    user_id bigint NOT NULL,
    title varchar(200) NOT NULL,
    items json NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE feedbacks (
    activity_id bigint NOT NULL,
    is_anonymous boolean DEFAULT true NOT NULL,
    allows_many boolean DEFAULT false NOT NULL,
    notifies_staff boolean DEFAULT false NOT NULL,
    numbers_questions boolean DEFAULT true NOT NULL,
    shows_analysis boolean DEFAULT false NOT NULL,
    completion_message text,
    next_url varchar(2048),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE file_resources (
    activity_id bigint NOT NULL,
    display varchar(10) DEFAULT 'auto' NOT NULL,
    show_size boolean DEFAULT false NOT NULL,
    show_type boolean DEFAULT false NOT NULL,
    show_date boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE files (
    id bigserial NOT NULL,
    attachable_type varchar(255) NOT NULL,
    attachable_id bigint NOT NULL,
    collection varchar(30) NOT NULL,
    disk varchar(20) NOT NULL,
    path varchar(255) NOT NULL,
    name varchar(255) NOT NULL,
    mime varchar(127) NOT NULL,
    size bigint NOT NULL,
    uploaded_by bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    folder varchar(255)
);

CREATE TABLE folders (
    activity_id bigint NOT NULL,
    inline boolean DEFAULT false NOT NULL,
    show_expanded boolean DEFAULT true NOT NULL,
    show_download boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE forum_subscriptions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    is_subscribed boolean NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE forums (
    activity_id bigint NOT NULL,
    students_can_start boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    type varchar(20) DEFAULT 'general' NOT NULL,
    max_attachment_kb integer DEFAULT 10240 NOT NULL,
    max_attachments smallint DEFAULT '9' NOT NULL,
    show_word_count boolean DEFAULT false NOT NULL,
    subscription_mode varchar(20) DEFAULT 'optional' NOT NULL,
    read_tracking varchar(20) DEFAULT 'optional' NOT NULL,
    block_period_days smallint DEFAULT '0' NOT NULL,
    block_threshold smallint DEFAULT '0' NOT NULL,
    warn_threshold smallint DEFAULT '0' NOT NULL,
    lock_after_days smallint,
    rating_roles varchar(20) DEFAULT 'none' NOT NULL,
    rating_aggregate varchar(20) DEFAULT 'average' NOT NULL,
    rating_max smallint DEFAULT '100' NOT NULL,
    rating_from timestamp(0),
    rating_to timestamp(0),
    grade_max smallint,
    completion_discussions smallint DEFAULT '0' NOT NULL,
    completion_replies smallint DEFAULT '0' NOT NULL,
    completion_posts smallint DEFAULT '0' NOT NULL
);

CREATE TABLE glossaries (
    activity_id bigint NOT NULL,
    approves_by_default boolean DEFAULT true NOT NULL,
    always_editable boolean DEFAULT true NOT NULL,
    allows_duplicates boolean DEFAULT false NOT NULL,
    allows_comments boolean DEFAULT false NOT NULL,
    auto_links boolean DEFAULT false NOT NULL,
    display_format varchar(20) DEFAULT 'dictionary' NOT NULL,
    per_page smallint DEFAULT '10' NOT NULL,
    shows_alphabet boolean DEFAULT true NOT NULL,
    shows_all boolean DEFAULT true NOT NULL,
    shows_special boolean DEFAULT true NOT NULL,
    allows_print boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE glossary_aliases (
    id bigserial NOT NULL,
    glossary_entry_id bigint NOT NULL,
    name varchar(200) NOT NULL
);

CREATE TABLE glossary_categories (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    name varchar(150) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE glossary_category_entry (
    glossary_category_id bigint NOT NULL,
    glossary_entry_id bigint NOT NULL
);

CREATE TABLE glossary_comments (
    id bigserial NOT NULL,
    glossary_entry_id bigint NOT NULL,
    user_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE glossary_entries (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    concept varchar(200) NOT NULL,
    sort_key varchar(200) NOT NULL,
    definition text NOT NULL,
    is_approved boolean DEFAULT false NOT NULL,
    is_linked boolean DEFAULT false NOT NULL,
    is_case_sensitive boolean DEFAULT false NOT NULL,
    is_whole_word boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE grade_categories (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    parent_id bigint,
    name varchar(200),
    aggregation varchar(20) DEFAULT 'natural' NOT NULL,
    exclude_empty boolean DEFAULT true NOT NULL,
    drop_lowest smallint DEFAULT '0' NOT NULL,
    keep_highest smallint DEFAULT '0' NOT NULL,
    max_points numeric(8,2) DEFAULT '100' NOT NULL,
    weight numeric(8,2),
    extra_credit boolean DEFAULT false NOT NULL,
    display varchar(20),
    decimals smallint,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    min_points numeric(8,2) DEFAULT '0' NOT NULL,
    pass_points numeric(8,2),
    is_visible boolean DEFAULT true NOT NULL,
    hidden_until timestamp(0),
    locked boolean DEFAULT false NOT NULL,
    hides_partial_total boolean DEFAULT false NOT NULL
);

CREATE TABLE grade_items (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    activity_id bigint,
    title varchar(200),
    max_points numeric(8,2) DEFAULT '100' NOT NULL,
    pass_points numeric(8,2),
    weight numeric(8,2),
    "position" integer NOT NULL,
    is_visible boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    category_id bigint,
    scale_id bigint,
    type varchar(8) DEFAULT 'value' NOT NULL,
    extra_credit boolean DEFAULT false NOT NULL,
    locked boolean DEFAULT false NOT NULL,
    lock_after timestamp(0),
    hidden_until timestamp(0),
    display varchar(20),
    decimals smallint,
    id_number varchar(100),
    min_points numeric(8,2) DEFAULT '0' NOT NULL,
    info text
);

CREATE TABLE grade_letters (
    id bigserial NOT NULL,
    course_id bigint,
    letter varchar(20) NOT NULL,
    lower_percent numeric(5,2) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE grades (
    id bigserial NOT NULL,
    grade_item_id bigint NOT NULL,
    user_id bigint NOT NULL,
    points numeric(8,2),
    feedback text,
    graded_by bigint,
    created_at timestamp(0),
    updated_at timestamp(0),
    activity_points numeric(8,2),
    overridden boolean DEFAULT false NOT NULL,
    is_filler boolean DEFAULT false NOT NULL,
    excluded boolean DEFAULT false NOT NULL,
    is_hidden boolean DEFAULT false NOT NULL,
    locked boolean DEFAULT false NOT NULL,
    hidden_until timestamp(0)
);

CREATE TABLE grading_comments (
    id bigserial NOT NULL,
    grading_form_id bigint NOT NULL,
    "position" integer NOT NULL,
    body text NOT NULL
);

CREATE TABLE grading_criteria (
    id bigserial NOT NULL,
    grading_form_id bigint NOT NULL,
    "position" integer NOT NULL,
    title text NOT NULL,
    student_text text,
    marker_text text,
    max_points numeric(8,2),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE grading_forms (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    method varchar(12) NOT NULL,
    status varchar(8) DEFAULT 'draft' NOT NULL,
    name varchar(200) NOT NULL,
    description text,
    options json,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE grading_levels (
    id bigserial NOT NULL,
    grading_criterion_id bigint NOT NULL,
    points numeric(8,2) NOT NULL,
    body text NOT NULL
);

CREATE TABLE grading_results (
    id bigserial NOT NULL,
    submission_id bigint NOT NULL,
    grading_criterion_id bigint NOT NULL,
    grading_level_id bigint,
    points numeric(8,2),
    comment text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE group_members (
    id bigserial NOT NULL,
    group_id bigint NOT NULL,
    user_id bigint NOT NULL,
    added_at timestamp(0) NOT NULL
);

CREATE TABLE grouping_groups (
    id bigserial NOT NULL,
    grouping_id bigint NOT NULL,
    group_id bigint NOT NULL
);

CREATE TABLE groupings (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    name varchar(150) NOT NULL,
    id_number varchar(100),
    description text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE groups (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    name varchar(150) NOT NULL,
    id_number varchar(100),
    description text,
    enrolment_key text,
    messaging boolean DEFAULT false NOT NULL,
    visibility varchar(12) DEFAULT 'all' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE lesson_answers (
    id bigserial NOT NULL,
    lesson_attempt_id bigint NOT NULL,
    lesson_page_id bigint NOT NULL,
    response json,
    is_correct boolean,
    points numeric(8,2),
    max_points numeric(8,2),
    feedback text,
    marked_by bigint,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE lesson_attempts (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    number smallint NOT NULL,
    lesson_page_id bigint,
    started_at timestamp(0) NOT NULL,
    expires_at timestamp(0),
    finished_at timestamp(0),
    percent numeric(8,2),
    created_at timestamp(0),
    updated_at timestamp(0),
    is_preview boolean DEFAULT false NOT NULL
);

CREATE TABLE lesson_pages (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    type varchar(20) NOT NULL,
    title varchar(200) NOT NULL,
    body text,
    in_menu boolean DEFAULT true NOT NULL,
    allows_several boolean DEFAULT false NOT NULL,
    answers json NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE lessons (
    activity_id bigint NOT NULL,
    shows_progress boolean DEFAULT false NOT NULL,
    shows_score boolean DEFAULT false NOT NULL,
    shows_menu boolean DEFAULT false NOT NULL,
    menu_min_percent smallint DEFAULT '0' NOT NULL,
    default_feedback boolean DEFAULT false NOT NULL,
    time_limit_minutes smallint,
    password text,
    allows_review boolean DEFAULT false NOT NULL,
    offers_retry boolean DEFAULT false NOT NULL,
    max_tries smallint DEFAULT '1' NOT NULL,
    after_correct varchar(20) DEFAULT 'normal' NOT NULL,
    pages_to_show smallint DEFAULT '0' NOT NULL,
    is_practice boolean DEFAULT false NOT NULL,
    custom_scoring boolean DEFAULT true NOT NULL,
    allows_retakes boolean DEFAULT false NOT NULL,
    retake_grading varchar(20) DEFAULT 'mean' NOT NULL,
    min_questions smallint DEFAULT '0' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    next_activity_id bigint
);

CREATE TABLE links (
    activity_id bigint NOT NULL,
    url varchar(2048) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    display varchar(10) DEFAULT 'auto' NOT NULL
);

CREATE TABLE lti_activities (
    activity_id bigint NOT NULL,
    lti_tool_id bigint NOT NULL,
    url varchar(2048),
    custom_params text,
    container varchar(20) DEFAULT 'default' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE lti_tools (
    id bigserial NOT NULL,
    course_id bigint,
    name varchar(200) NOT NULL,
    description text,
    url varchar(2048) NOT NULL,
    version varchar(10) DEFAULT '1.3' NOT NULL,
    consumer_key varchar(200),
    secret text,
    client_id varchar(40) NOT NULL,
    login_url varchar(2048),
    redirect_urls json,
    custom_params text,
    container varchar(20) DEFAULT 'embed' NOT NULL,
    shares_name boolean DEFAULT false NOT NULL,
    shares_email boolean DEFAULT false NOT NULL,
    accepts_grades boolean DEFAULT false NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    public_key text
);

CREATE TABLE message_deletions (
    id bigserial NOT NULL,
    message_id bigint NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE messages (
    id bigserial NOT NULL,
    conversation_id bigint NOT NULL,
    sender_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE notifications (
    id uuid NOT NULL,
    type varchar(255) NOT NULL,
    notifiable_type varchar(255) NOT NULL,
    notifiable_id bigint NOT NULL,
    data text NOT NULL,
    read_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE outcomes (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    scale_id bigint,
    name varchar(200) NOT NULL,
    short_name varchar(60) NOT NULL,
    description text,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE pages (
    activity_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    show_title boolean DEFAULT true NOT NULL,
    show_description boolean DEFAULT true NOT NULL,
    show_modified boolean DEFAULT true NOT NULL
);

CREATE TABLE password_reset_tokens (
    email varchar(255) NOT NULL,
    token varchar(255) NOT NULL,
    created_at timestamp(0)
);

CREATE TABLE policies (
    id bigserial NOT NULL,
    title varchar(150) NOT NULL,
    type varchar(20) DEFAULT 'site' NOT NULL,
    summary text,
    body text NOT NULL,
    optional boolean DEFAULT false NOT NULL,
    status varchar(20) DEFAULT 'draft' NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    audience varchar(20) DEFAULT 'signed_in' NOT NULL
);

CREATE TABLE policy_agreements (
    id bigserial NOT NULL,
    policy_id bigint NOT NULL,
    version integer NOT NULL,
    user_id bigint NOT NULL,
    agreed_at timestamp(0) NOT NULL
);

CREATE TABLE post_ratings (
    id bigserial NOT NULL,
    post_id bigint NOT NULL,
    user_id bigint NOT NULL,
    rating smallint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE post_reads (
    id bigserial NOT NULL,
    post_id bigint NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE posts (
    id bigserial NOT NULL,
    discussion_id bigint NOT NULL,
    user_id bigint NOT NULL,
    parent_id bigint,
    body text NOT NULL,
    edited_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    subject varchar(255),
    word_count integer,
    private_to_user_id bigint,
    edited_by bigint
);

CREATE TABLE private_folder_files (
    file_id bigint NOT NULL,
    folder_id bigint NOT NULL
);

CREATE TABLE private_folders (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    parent_id bigint,
    name varchar(100) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE profile_fields (
    id bigserial NOT NULL,
    shortname varchar(50) NOT NULL,
    name varchar(150) NOT NULL,
    type varchar(20) NOT NULL,
    options json,
    required boolean DEFAULT false NOT NULL,
    locked boolean DEFAULT false NOT NULL,
    visibility varchar(20) DEFAULT 'user' NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    default_value text,
    unique_values boolean DEFAULT false NOT NULL,
    on_signup boolean DEFAULT false NOT NULL
);

CREATE TABLE profile_values (
    id bigserial NOT NULL,
    profile_field_id bigint NOT NULL,
    user_id bigint NOT NULL,
    value text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE question_categories (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    parent_id bigint,
    name varchar(200) NOT NULL,
    info text,
    id_number varchar(100),
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE question_tags (
    id bigserial NOT NULL,
    question_id bigint NOT NULL,
    tag varchar(60) NOT NULL
);

CREATE TABLE question_versions (
    id bigserial NOT NULL,
    question_id bigint NOT NULL,
    number integer NOT NULL,
    type varchar(30) NOT NULL,
    name varchar(255) NOT NULL,
    text text NOT NULL,
    default_mark numeric(8,2) DEFAULT '1' NOT NULL,
    general_feedback text,
    content json,
    answer_key json,
    created_by bigint,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE questions (
    id bigserial NOT NULL,
    category_id bigint NOT NULL,
    type varchar(30) NOT NULL,
    status varchar(20) DEFAULT 'ready' NOT NULL,
    id_number varchar(100),
    created_by bigint,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE quiz_answers (
    id bigserial NOT NULL,
    quiz_attempt_id bigint NOT NULL,
    "position" integer NOT NULL,
    question json NOT NULL,
    answer_key json,
    max_points numeric(8,2) NOT NULL,
    response json,
    points numeric(12,5),
    feedback text,
    marked_by bigint,
    created_at timestamp(0),
    updated_at timestamp(0),
    question_id bigint NOT NULL,
    slot integer,
    page smallint DEFAULT '1' NOT NULL,
    heading varchar(200),
    flagged boolean DEFAULT false NOT NULL,
    tries json,
    state varchar(20)
);

CREATE TABLE quiz_attempts (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    number smallint NOT NULL,
    status varchar(20) NOT NULL,
    started_at timestamp(0) NOT NULL,
    expires_at timestamp(0),
    submitted_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0),
    current_page smallint DEFAULT '1' NOT NULL,
    behaviour varchar(30) DEFAULT 'deferred' NOT NULL
);

CREATE TABLE quiz_feedback_bands (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    min_percent numeric(5,2) NOT NULL,
    text text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE quiz_overrides (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint,
    group_id bigint,
    opens_at timestamp(0),
    due_at timestamp(0),
    closes_at timestamp(0),
    time_limit_minutes smallint,
    max_attempts smallint,
    password varchar(255),
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE quiz_questions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    type varchar(20) NOT NULL,
    prompt text NOT NULL,
    options json,
    answer_key json,
    explanation text,
    points numeric(8,2) DEFAULT '1' NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE quiz_sections (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    heading varchar(200),
    "position" integer NOT NULL,
    shuffle boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE quiz_slots (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    section_id bigint NOT NULL,
    question_id bigint,
    version integer,
    mark numeric(8,2) DEFAULT '1' NOT NULL,
    page smallint DEFAULT '1' NOT NULL,
    "position" integer NOT NULL,
    random_category_id bigint,
    random_subcategories boolean DEFAULT true NOT NULL,
    random_tags json,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE quizzes (
    activity_id bigint NOT NULL,
    time_limit_minutes smallint,
    max_attempts smallint DEFAULT '1',
    grading_method varchar(20) DEFAULT 'highest' NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    time_expiry_action varchar(20) DEFAULT 'submit' NOT NULL,
    grace_seconds integer,
    navigation varchar(20) DEFAULT 'free' NOT NULL,
    questions_per_page smallint DEFAULT '1' NOT NULL,
    behaviour varchar(30) DEFAULT 'deferred' NOT NULL,
    shuffle_within boolean DEFAULT false NOT NULL,
    builds_on_last boolean DEFAULT false NOT NULL,
    delay_first_seconds integer,
    delay_later_seconds integer,
    password varchar(255),
    decimals_grade smallint DEFAULT '2' NOT NULL,
    decimals_marks smallint,
    show_user_picture varchar(10) DEFAULT 'none' NOT NULL,
    review json
);

CREATE TABLE recent_items (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    activity_id bigint NOT NULL,
    visited_at timestamp(0) NOT NULL
);

CREATE TABLE record_comments (
    id bigserial NOT NULL,
    record_id bigint NOT NULL,
    user_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE record_fields (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    type varchar(20) NOT NULL,
    name varchar(100) NOT NULL,
    description varchar(255),
    is_required boolean DEFAULT false NOT NULL,
    choices json,
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE record_sets (
    activity_id bigint NOT NULL,
    needs_approval boolean DEFAULT false NOT NULL,
    edit_approved boolean DEFAULT false NOT NULL,
    allows_comments boolean DEFAULT false NOT NULL,
    entries_to_complete smallint DEFAULT '0' NOT NULL,
    entries_to_view smallint DEFAULT '0' NOT NULL,
    max_entries smallint DEFAULT '0' NOT NULL,
    read_only_from timestamp(0),
    read_only_until timestamp(0),
    sort_by varchar(20) DEFAULT 'added' NOT NULL,
    sort_descending boolean DEFAULT false NOT NULL,
    list_template text,
    single_template text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE record_values (
    id bigserial NOT NULL,
    record_id bigint NOT NULL,
    record_field_id bigint NOT NULL,
    value text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE records (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    group_id bigint,
    is_approved boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE scales (
    id bigserial NOT NULL,
    course_id bigint,
    name varchar(150) NOT NULL,
    words json NOT NULL,
    description text,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE scheduled_runs (
    id bigserial NOT NULL,
    task varchar(150) NOT NULL,
    started_at timestamp(0) NOT NULL,
    finished_at timestamp(0),
    ok boolean,
    output text
);

CREATE TABLE sections (
    id bigserial NOT NULL,
    course_id bigint NOT NULL,
    title varchar(200) NOT NULL,
    summary text,
    "position" integer NOT NULL,
    is_visible boolean DEFAULT true NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0),
    is_highlighted boolean DEFAULT false NOT NULL,
    parent_activity_id bigint,
    availability json
);

CREATE TABLE settings (
    key varchar(100) NOT NULL,
    value text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE submission_comments (
    id bigserial NOT NULL,
    submission_id bigint NOT NULL,
    user_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE submissions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    number smallint DEFAULT '1' NOT NULL,
    status varchar(20) NOT NULL,
    body text,
    submitted_at timestamp(0),
    extended_until timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0),
    locked boolean DEFAULT false NOT NULL,
    workflow_state varchar(20) DEFAULT 'not_marked' NOT NULL,
    marker_id bigint,
    group_id bigint,
    confirmed_by json,
    held_points numeric(8,2),
    held_feedback text,
    held_by bigint,
    modified_at timestamp(0)
);

CREATE TABLE user_preferences (
    id bigserial NOT NULL,
    user_id bigint NOT NULL,
    name varchar(100) NOT NULL,
    value text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE users (
    id bigserial NOT NULL,
    name varchar(255) NOT NULL,
    email varchar(255) NOT NULL,
    email_verified_at timestamp(0),
    password varchar(255) NOT NULL,
    remember_token varchar(100),
    created_at timestamp(0),
    updated_at timestamp(0),
    site_role varchar(20) DEFAULT 'member' NOT NULL,
    timezone varchar(64),
    email_notifications boolean DEFAULT true NOT NULL,
    suspended_at timestamp(0),
    erased_at timestamp(0),
    country varchar(2),
    city varchar(120),
    description text,
    interests json,
    web_page varchar(255),
    phone varchar(30),
    email_visibility varchar(10) DEFAULT 'course' NOT NULL,
    avatar_file_id bigint,
    avatar_description varchar(200),
    calendar_token varchar(64),
    first_login_at timestamp(0),
    last_login_at timestamp(0),
    last_access_at timestamp(0),
    must_change_password boolean DEFAULT false NOT NULL,
    two_factor_secret text,
    two_factor_recovery_codes text,
    two_factor_confirmed_at timestamp(0)
);

CREATE TABLE wiki_comments (
    id bigserial NOT NULL,
    wiki_page_id bigint NOT NULL,
    user_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE wiki_pages (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    group_id bigint,
    user_id bigint,
    space varchar(30) NOT NULL,
    title varchar(200) NOT NULL,
    title_key varchar(240) NOT NULL,
    locked_by bigint,
    locked_at timestamp(0),
    created_at timestamp(0),
    updated_at timestamp(0),
    deleted_at timestamp(0)
);

CREATE TABLE wiki_versions (
    id bigserial NOT NULL,
    wiki_page_id bigint NOT NULL,
    number integer NOT NULL,
    user_id bigint NOT NULL,
    body text NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE wikis (
    activity_id bigint NOT NULL,
    mode varchar(20) DEFAULT 'collaborative' NOT NULL,
    first_page varchar(200) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshop_assessments (
    id bigserial NOT NULL,
    workshop_submission_id bigint NOT NULL,
    user_id bigint NOT NULL,
    weight smallint DEFAULT '1' NOT NULL,
    percent numeric(8,2),
    feedback text,
    assessed_at timestamp(0),
    quality_percent numeric(8,2),
    quality_override numeric(8,2),
    overridden_by bigint,
    reviewer_feedback text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshop_criteria (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    description text NOT NULL,
    max_points numeric(8,2) DEFAULT '10' NOT NULL,
    weight smallint DEFAULT '1' NOT NULL,
    no_label varchar(50),
    yes_label varchar(50),
    "position" integer NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshop_levels (
    id bigserial NOT NULL,
    workshop_criterion_id bigint NOT NULL,
    definition text NOT NULL,
    points numeric(8,2) NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshop_scores (
    id bigserial NOT NULL,
    workshop_assessment_id bigint NOT NULL,
    workshop_criterion_id bigint NOT NULL,
    workshop_level_id bigint,
    points numeric(8,2),
    comment text,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshop_submissions (
    id bigserial NOT NULL,
    activity_id bigint NOT NULL,
    user_id bigint NOT NULL,
    example_number smallint DEFAULT '0' NOT NULL,
    title varchar(200) NOT NULL,
    body text,
    submitted_at timestamp(0) NOT NULL,
    percent numeric(8,2),
    override_percent numeric(8,2),
    overridden_by bigint,
    feedback text,
    is_published boolean DEFAULT false NOT NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
);

CREATE TABLE workshops (
    activity_id bigint NOT NULL,
    phase varchar(20) DEFAULT 'setup' NOT NULL,
    strategy varchar(20) DEFAULT 'accumulative' NOT NULL,
    assessment_item_id bigint,
    assessment_points numeric(8,2) DEFAULT '20' NOT NULL,
    submission_instructions text,
    assessment_instructions text,
    conclusion text,
    text_mode varchar(20) DEFAULT 'optional' NOT NULL,
    files_mode varchar(20) DEFAULT 'optional' NOT NULL,
    max_files smallint DEFAULT '1' NOT NULL,
    late_submissions boolean DEFAULT false NOT NULL,
    self_assessment boolean DEFAULT false NOT NULL,
    feedback_mode varchar(20) DEFAULT 'optional' NOT NULL,
    examples_mode varchar(20) DEFAULT 'off' NOT NULL,
    assess_from timestamp(0),
    assess_until timestamp(0),
    auto_switch boolean DEFAULT false NOT NULL,
    strictness smallint DEFAULT '3' NOT NULL,
    error_grades json,
    scheduled_allocation json,
    created_at timestamp(0),
    updated_at timestamp(0),
    submit_from timestamp(0)
);

ALTER TABLE activities ADD CONSTRAINT activities_pkey PRIMARY KEY (id);
ALTER TABLE activity_completions ADD CONSTRAINT activity_completions_activity_id_user_id_unique UNIQUE (activity_id, user_id);
ALTER TABLE activity_completions ADD CONSTRAINT activity_completions_pkey PRIMARY KEY (id);
ALTER TABLE activity_outcome ADD CONSTRAINT activity_outcome_outcome_id_activity_id_unique UNIQUE (outcome_id, activity_id);
ALTER TABLE activity_outcome ADD CONSTRAINT activity_outcome_pkey PRIMARY KEY (id);
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_activity_id_group_id_unique UNIQUE (activity_id, group_id);
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_activity_id_user_id_unique UNIQUE (activity_id, user_id);
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_pkey PRIMARY KEY (id);
ALTER TABLE assignment_participants ADD CONSTRAINT assignment_participants_activity_id_number_unique UNIQUE (activity_id, number);
ALTER TABLE assignment_participants ADD CONSTRAINT assignment_participants_activity_id_user_id_unique UNIQUE (activity_id, user_id);
ALTER TABLE assignment_participants ADD CONSTRAINT assignment_participants_pkey PRIMARY KEY (id);
ALTER TABLE assignments ADD CONSTRAINT assignments_pkey PRIMARY KEY (activity_id);
ALTER TABLE audit_events ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);
ALTER TABLE backups ADD CONSTRAINT backups_pkey PRIMARY KEY (id);
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_badge_id_user_id_unique UNIQUE (badge_id, user_id);
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_hash_unique UNIQUE (hash);
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_pkey PRIMARY KEY (id);
ALTER TABLE badges ADD CONSTRAINT badges_pkey PRIMARY KEY (id);
ALTER TABLE blocked_users ADD CONSTRAINT blocked_users_pkey PRIMARY KEY (id);
ALTER TABLE blocked_users ADD CONSTRAINT blocked_users_user_id_blocked_id_unique UNIQUE (user_id, blocked_id);
ALTER TABLE book_chapters ADD CONSTRAINT book_chapters_pkey PRIMARY KEY (id);
ALTER TABLE books ADD CONSTRAINT books_pkey PRIMARY KEY (activity_id);
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_pkey PRIMARY KEY (id);
ALTER TABLE calendar_subscriptions ADD CONSTRAINT calendar_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE categories ADD CONSTRAINT categories_idnumber_unique UNIQUE (idnumber);
ALTER TABLE categories ADD CONSTRAINT categories_pkey PRIMARY KEY (id);
ALTER TABLE choice_answers ADD CONSTRAINT choice_answers_choice_option_id_user_id_unique UNIQUE (choice_option_id, user_id);
ALTER TABLE choice_answers ADD CONSTRAINT choice_answers_pkey PRIMARY KEY (id);
ALTER TABLE choice_options ADD CONSTRAINT choice_options_pkey PRIMARY KEY (id);
ALTER TABLE choices ADD CONSTRAINT choices_pkey PRIMARY KEY (activity_id);
ALTER TABLE cohort_members ADD CONSTRAINT cohort_members_cohort_id_user_id_unique UNIQUE (cohort_id, user_id);
ALTER TABLE cohort_members ADD CONSTRAINT cohort_members_pkey PRIMARY KEY (id);
ALTER TABLE cohorts ADD CONSTRAINT cohorts_code_unique UNIQUE (code);
ALTER TABLE cohorts ADD CONSTRAINT cohorts_pkey PRIMARY KEY (id);
ALTER TABLE contacts ADD CONSTRAINT contacts_pkey PRIMARY KEY (id);
ALTER TABLE contacts ADD CONSTRAINT contacts_user_id_contact_id_unique UNIQUE (user_id, contact_id);
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_conversation_id_user_id_unique UNIQUE (conversation_id, user_id);
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_pkey PRIMARY KEY (id);
ALTER TABLE conversations ADD CONSTRAINT conversations_group_id_unique UNIQUE (group_id);
ALTER TABLE conversations ADD CONSTRAINT conversations_pair_key_unique UNIQUE (pair_key);
ALTER TABLE conversations ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);
ALTER TABLE course_copies ADD CONSTRAINT course_copies_pkey PRIMARY KEY (id);
ALTER TABLE course_user_flags ADD CONSTRAINT course_user_flags_pkey PRIMARY KEY (id);
ALTER TABLE course_user_flags ADD CONSTRAINT course_user_flags_user_id_course_id_unique UNIQUE (user_id, course_id);
ALTER TABLE courses ADD CONSTRAINT courses_code_unique UNIQUE (code);
ALTER TABLE courses ADD CONSTRAINT courses_pkey PRIMARY KEY (id);
ALTER TABLE dashboard_blocks ADD CONSTRAINT dashboard_blocks_pkey PRIMARY KEY (id);
ALTER TABLE data_requests ADD CONSTRAINT data_requests_pkey PRIMARY KEY (id);
ALTER TABLE discussion_stars ADD CONSTRAINT discussion_stars_discussion_id_user_id_unique UNIQUE (discussion_id, user_id);
ALTER TABLE discussion_stars ADD CONSTRAINT discussion_stars_pkey PRIMARY KEY (id);
ALTER TABLE discussion_subscriptions ADD CONSTRAINT discussion_subscriptions_discussion_id_user_id_unique UNIQUE (discussion_id, user_id);
ALTER TABLE discussion_subscriptions ADD CONSTRAINT discussion_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE discussions ADD CONSTRAINT discussions_pkey PRIMARY KEY (id);
ALTER TABLE enrolment_methods ADD CONSTRAINT enrolment_methods_pkey PRIMARY KEY (id);
ALTER TABLE enrolments ADD CONSTRAINT enrolments_course_id_user_id_unique UNIQUE (course_id, user_id);
ALTER TABLE enrolments ADD CONSTRAINT enrolments_pkey PRIMARY KEY (id);
ALTER TABLE feedback_answers ADD CONSTRAINT feedback_answers_feedback_response_id_feedback_item_id_unique UNIQUE (feedback_response_id, feedback_item_id);
ALTER TABLE feedback_answers ADD CONSTRAINT feedback_answers_pkey PRIMARY KEY (id);
ALTER TABLE feedback_items ADD CONSTRAINT feedback_items_pkey PRIMARY KEY (id);
ALTER TABLE feedback_respondents ADD CONSTRAINT feedback_respondents_pkey PRIMARY KEY (activity_id, user_id);
ALTER TABLE feedback_responses ADD CONSTRAINT feedback_responses_activity_id_number_unique UNIQUE (activity_id, number);
ALTER TABLE feedback_responses ADD CONSTRAINT feedback_responses_pkey PRIMARY KEY (id);
ALTER TABLE feedback_templates ADD CONSTRAINT feedback_templates_pkey PRIMARY KEY (id);
ALTER TABLE feedbacks ADD CONSTRAINT feedbacks_pkey PRIMARY KEY (activity_id);
ALTER TABLE file_resources ADD CONSTRAINT file_resources_pkey PRIMARY KEY (activity_id);
ALTER TABLE files ADD CONSTRAINT files_path_unique UNIQUE (path);
ALTER TABLE files ADD CONSTRAINT files_pkey PRIMARY KEY (id);
ALTER TABLE folders ADD CONSTRAINT folders_pkey PRIMARY KEY (activity_id);
ALTER TABLE forum_subscriptions ADD CONSTRAINT forum_subscriptions_activity_id_user_id_unique UNIQUE (activity_id, user_id);
ALTER TABLE forum_subscriptions ADD CONSTRAINT forum_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE forums ADD CONSTRAINT forums_pkey PRIMARY KEY (activity_id);
ALTER TABLE glossaries ADD CONSTRAINT glossaries_pkey PRIMARY KEY (activity_id);
ALTER TABLE glossary_aliases ADD CONSTRAINT glossary_aliases_glossary_entry_id_name_unique UNIQUE (glossary_entry_id, name);
ALTER TABLE glossary_aliases ADD CONSTRAINT glossary_aliases_pkey PRIMARY KEY (id);
ALTER TABLE glossary_categories ADD CONSTRAINT glossary_categories_activity_id_name_unique UNIQUE (activity_id, name);
ALTER TABLE glossary_categories ADD CONSTRAINT glossary_categories_pkey PRIMARY KEY (id);
ALTER TABLE glossary_category_entry ADD CONSTRAINT glossary_category_entry_pkey PRIMARY KEY (glossary_category_id, glossary_entry_id);
ALTER TABLE glossary_comments ADD CONSTRAINT glossary_comments_pkey PRIMARY KEY (id);
ALTER TABLE glossary_entries ADD CONSTRAINT glossary_entries_pkey PRIMARY KEY (id);
ALTER TABLE grade_categories ADD CONSTRAINT grade_categories_pkey PRIMARY KEY (id);
ALTER TABLE grade_items ADD CONSTRAINT grade_items_activity_id_unique UNIQUE (activity_id);
ALTER TABLE grade_items ADD CONSTRAINT grade_items_pkey PRIMARY KEY (id);
ALTER TABLE grade_letters ADD CONSTRAINT grade_letters_pkey PRIMARY KEY (id);
ALTER TABLE grades ADD CONSTRAINT grades_grade_item_id_user_id_unique UNIQUE (grade_item_id, user_id);
ALTER TABLE grades ADD CONSTRAINT grades_pkey PRIMARY KEY (id);
ALTER TABLE grading_comments ADD CONSTRAINT grading_comments_pkey PRIMARY KEY (id);
ALTER TABLE grading_criteria ADD CONSTRAINT grading_criteria_pkey PRIMARY KEY (id);
ALTER TABLE grading_forms ADD CONSTRAINT grading_forms_activity_id_method_unique UNIQUE (activity_id, method);
ALTER TABLE grading_forms ADD CONSTRAINT grading_forms_pkey PRIMARY KEY (id);
ALTER TABLE grading_levels ADD CONSTRAINT grading_levels_pkey PRIMARY KEY (id);
ALTER TABLE grading_results ADD CONSTRAINT grading_results_pkey PRIMARY KEY (id);
ALTER TABLE grading_results ADD CONSTRAINT grading_results_submission_id_grading_criterion_id_unique UNIQUE (submission_id, grading_criterion_id);
ALTER TABLE group_members ADD CONSTRAINT group_members_group_id_user_id_unique UNIQUE (group_id, user_id);
ALTER TABLE group_members ADD CONSTRAINT group_members_pkey PRIMARY KEY (id);
ALTER TABLE grouping_groups ADD CONSTRAINT grouping_groups_grouping_id_group_id_unique UNIQUE (grouping_id, group_id);
ALTER TABLE grouping_groups ADD CONSTRAINT grouping_groups_pkey PRIMARY KEY (id);
ALTER TABLE groupings ADD CONSTRAINT groupings_course_id_name_unique UNIQUE (course_id, name);
ALTER TABLE groupings ADD CONSTRAINT groupings_pkey PRIMARY KEY (id);
ALTER TABLE groups ADD CONSTRAINT groups_course_id_name_unique UNIQUE (course_id, name);
ALTER TABLE groups ADD CONSTRAINT groups_pkey PRIMARY KEY (id);
ALTER TABLE lesson_answers ADD CONSTRAINT lesson_answers_pkey PRIMARY KEY (id);
ALTER TABLE lesson_attempts ADD CONSTRAINT lesson_attempts_activity_id_user_id_number_unique UNIQUE (activity_id, user_id, number);
ALTER TABLE lesson_attempts ADD CONSTRAINT lesson_attempts_pkey PRIMARY KEY (id);
ALTER TABLE lesson_pages ADD CONSTRAINT lesson_pages_pkey PRIMARY KEY (id);
ALTER TABLE lessons ADD CONSTRAINT lessons_pkey PRIMARY KEY (activity_id);
ALTER TABLE links ADD CONSTRAINT links_pkey PRIMARY KEY (activity_id);
ALTER TABLE lti_activities ADD CONSTRAINT lti_activities_pkey PRIMARY KEY (activity_id);
ALTER TABLE lti_tools ADD CONSTRAINT lti_tools_client_id_unique UNIQUE (client_id);
ALTER TABLE lti_tools ADD CONSTRAINT lti_tools_pkey PRIMARY KEY (id);
ALTER TABLE message_deletions ADD CONSTRAINT message_deletions_message_id_user_id_unique UNIQUE (message_id, user_id);
ALTER TABLE message_deletions ADD CONSTRAINT message_deletions_pkey PRIMARY KEY (id);
ALTER TABLE messages ADD CONSTRAINT messages_pkey PRIMARY KEY (id);
ALTER TABLE notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
ALTER TABLE outcomes ADD CONSTRAINT outcomes_pkey PRIMARY KEY (id);
ALTER TABLE pages ADD CONSTRAINT pages_pkey PRIMARY KEY (activity_id);
ALTER TABLE password_reset_tokens ADD CONSTRAINT password_reset_tokens_pkey PRIMARY KEY (email);
ALTER TABLE policies ADD CONSTRAINT policies_pkey PRIMARY KEY (id);
ALTER TABLE policy_agreements ADD CONSTRAINT policy_agreements_pkey PRIMARY KEY (id);
ALTER TABLE policy_agreements ADD CONSTRAINT policy_agreements_policy_id_version_user_id_unique UNIQUE (policy_id, version, user_id);
ALTER TABLE post_ratings ADD CONSTRAINT post_ratings_pkey PRIMARY KEY (id);
ALTER TABLE post_ratings ADD CONSTRAINT post_ratings_post_id_user_id_unique UNIQUE (post_id, user_id);
ALTER TABLE post_reads ADD CONSTRAINT post_reads_pkey PRIMARY KEY (id);
ALTER TABLE post_reads ADD CONSTRAINT post_reads_post_id_user_id_unique UNIQUE (post_id, user_id);
ALTER TABLE posts ADD CONSTRAINT posts_pkey PRIMARY KEY (id);
ALTER TABLE private_folder_files ADD CONSTRAINT private_folder_files_pkey PRIMARY KEY (file_id);
ALTER TABLE private_folders ADD CONSTRAINT private_folders_pkey PRIMARY KEY (id);
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_pkey PRIMARY KEY (id);
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_shortname_unique UNIQUE (shortname);
ALTER TABLE profile_values ADD CONSTRAINT profile_values_pkey PRIMARY KEY (id);
ALTER TABLE profile_values ADD CONSTRAINT profile_values_profile_field_id_user_id_unique UNIQUE (profile_field_id, user_id);
ALTER TABLE question_categories ADD CONSTRAINT question_categories_pkey PRIMARY KEY (id);
ALTER TABLE question_tags ADD CONSTRAINT question_tags_pkey PRIMARY KEY (id);
ALTER TABLE question_tags ADD CONSTRAINT question_tags_question_id_tag_unique UNIQUE (question_id, tag);
ALTER TABLE question_versions ADD CONSTRAINT question_versions_pkey PRIMARY KEY (id);
ALTER TABLE question_versions ADD CONSTRAINT question_versions_question_id_number_unique UNIQUE (question_id, number);
ALTER TABLE questions ADD CONSTRAINT questions_pkey PRIMARY KEY (id);
ALTER TABLE quiz_answers ADD CONSTRAINT quiz_answers_pkey PRIMARY KEY (id);
ALTER TABLE quiz_answers ADD CONSTRAINT quiz_answers_quiz_attempt_id_question_id_unique UNIQUE (quiz_attempt_id, question_id);
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_activity_id_user_id_number_unique UNIQUE (activity_id, user_id, number);
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_pkey PRIMARY KEY (id);
ALTER TABLE quiz_feedback_bands ADD CONSTRAINT quiz_feedback_bands_pkey PRIMARY KEY (id);
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_activity_id_group_id_unique UNIQUE (activity_id, group_id);
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_activity_id_user_id_unique UNIQUE (activity_id, user_id);
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_pkey PRIMARY KEY (id);
ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_pkey PRIMARY KEY (id);
ALTER TABLE quiz_sections ADD CONSTRAINT quiz_sections_pkey PRIMARY KEY (id);
ALTER TABLE quiz_slots ADD CONSTRAINT quiz_slots_pkey PRIMARY KEY (id);
ALTER TABLE quizzes ADD CONSTRAINT quizzes_pkey PRIMARY KEY (activity_id);
ALTER TABLE recent_items ADD CONSTRAINT recent_items_pkey PRIMARY KEY (id);
ALTER TABLE recent_items ADD CONSTRAINT recent_items_user_id_activity_id_unique UNIQUE (user_id, activity_id);
ALTER TABLE record_comments ADD CONSTRAINT record_comments_pkey PRIMARY KEY (id);
ALTER TABLE record_fields ADD CONSTRAINT record_fields_pkey PRIMARY KEY (id);
ALTER TABLE record_sets ADD CONSTRAINT record_sets_pkey PRIMARY KEY (activity_id);
ALTER TABLE record_values ADD CONSTRAINT record_values_pkey PRIMARY KEY (id);
ALTER TABLE record_values ADD CONSTRAINT record_values_record_id_record_field_id_unique UNIQUE (record_id, record_field_id);
ALTER TABLE records ADD CONSTRAINT records_pkey PRIMARY KEY (id);
ALTER TABLE scales ADD CONSTRAINT scales_pkey PRIMARY KEY (id);
ALTER TABLE scheduled_runs ADD CONSTRAINT scheduled_runs_pkey PRIMARY KEY (id);
ALTER TABLE sections ADD CONSTRAINT sections_id_course_id_unique UNIQUE (id, course_id);
ALTER TABLE sections ADD CONSTRAINT sections_parent_activity_id_unique UNIQUE (parent_activity_id);
ALTER TABLE sections ADD CONSTRAINT sections_pkey PRIMARY KEY (id);
ALTER TABLE settings ADD CONSTRAINT settings_pkey PRIMARY KEY (key);
ALTER TABLE submission_comments ADD CONSTRAINT submission_comments_pkey PRIMARY KEY (id);
ALTER TABLE submissions ADD CONSTRAINT submissions_activity_id_user_id_number_unique UNIQUE (activity_id, user_id, number);
ALTER TABLE submissions ADD CONSTRAINT submissions_pkey PRIMARY KEY (id);
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (id);
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_user_id_name_unique UNIQUE (user_id, name);
ALTER TABLE users ADD CONSTRAINT users_calendar_token_unique UNIQUE (calendar_token);
ALTER TABLE users ADD CONSTRAINT users_email_unique UNIQUE (email);
ALTER TABLE users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE wiki_comments ADD CONSTRAINT wiki_comments_pkey PRIMARY KEY (id);
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_activity_id_space_title_key_unique UNIQUE (activity_id, space, title_key);
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_pkey PRIMARY KEY (id);
ALTER TABLE wiki_versions ADD CONSTRAINT wiki_versions_pkey PRIMARY KEY (id);
ALTER TABLE wiki_versions ADD CONSTRAINT wiki_versions_wiki_page_id_number_unique UNIQUE (wiki_page_id, number);
ALTER TABLE wikis ADD CONSTRAINT wikis_pkey PRIMARY KEY (activity_id);
ALTER TABLE workshop_assessments ADD CONSTRAINT workshop_assessments_pkey PRIMARY KEY (id);
ALTER TABLE workshop_assessments ADD CONSTRAINT workshop_assessments_workshop_submission_id_user_id_unique UNIQUE (workshop_submission_id, user_id);
ALTER TABLE workshop_criteria ADD CONSTRAINT workshop_criteria_pkey PRIMARY KEY (id);
ALTER TABLE workshop_levels ADD CONSTRAINT workshop_levels_pkey PRIMARY KEY (id);
ALTER TABLE workshop_scores ADD CONSTRAINT workshop_scores_pkey PRIMARY KEY (id);
ALTER TABLE workshop_scores ADD CONSTRAINT workshop_scores_workshop_assessment_id_workshop_criterion_id_un UNIQUE (workshop_assessment_id, workshop_criterion_id);
ALTER TABLE workshop_submissions ADD CONSTRAINT workshop_submissions_activity_id_user_id_example_number_unique UNIQUE (activity_id, user_id, example_number);
ALTER TABLE workshop_submissions ADD CONSTRAINT workshop_submissions_pkey PRIMARY KEY (id);
ALTER TABLE workshops ADD CONSTRAINT workshops_pkey PRIMARY KEY (activity_id);

CREATE INDEX activities_course_id_due_at_index ON activities (course_id, due_at);
CREATE INDEX activities_grouping_id_index ON activities (grouping_id);
CREATE INDEX activities_section_id_position_index ON activities (section_id, "position");
CREATE INDEX activity_completions_set_by_index ON activity_completions (set_by);
CREATE INDEX activity_completions_user_id_index ON activity_completions (user_id);
CREATE INDEX activity_outcome_activity_id_index ON activity_outcome (activity_id);
CREATE INDEX assignment_overrides_group_id_index ON assignment_overrides (group_id);
CREATE INDEX assignment_overrides_user_id_index ON assignment_overrides (user_id);
CREATE INDEX assignment_participants_user_id_index ON assignment_participants (user_id);
CREATE INDEX audit_events_course_id_created_at_index ON audit_events (course_id, created_at);
CREATE INDEX audit_events_created_at_id_index ON audit_events (created_at, id);
CREATE INDEX audit_events_name_created_at_index ON audit_events (name, created_at);
CREATE INDEX audit_events_subject_type_subject_id_index ON audit_events (subject_type, subject_id);
CREATE INDEX audit_events_user_id_created_at_index ON audit_events (user_id, created_at);
CREATE INDEX backups_course_id_created_at_index ON backups (course_id, created_at);
CREATE INDEX backups_created_by_index ON backups (created_by);
CREATE INDEX badge_awards_awarded_by_index ON badge_awards (awarded_by);
CREATE INDEX badge_awards_user_id_index ON badge_awards (user_id);
CREATE INDEX badges_course_id_index ON badges (course_id);
CREATE INDEX badges_created_by_index ON badges (created_by);
CREATE INDEX blocked_users_blocked_id_index ON blocked_users (blocked_id);
CREATE INDEX book_chapters_activity_id_position_index ON book_chapters (activity_id, "position");
CREATE INDEX calendar_events_course_id_starts_at_index ON calendar_events (course_id, starts_at);
CREATE INDEX calendar_events_group_id_index ON calendar_events (group_id);
CREATE INDEX calendar_events_series_index ON calendar_events (series);
CREATE INDEX calendar_events_subscription_id_uid_index ON calendar_events (subscription_id, uid);
CREATE INDEX calendar_events_type_starts_at_index ON calendar_events (type, starts_at);
CREATE INDEX calendar_events_user_id_index ON calendar_events (user_id);
CREATE INDEX calendar_subscriptions_course_id_index ON calendar_subscriptions (course_id);
CREATE INDEX calendar_subscriptions_user_id_index ON calendar_subscriptions (user_id);
CREATE INDEX categories_parent_id_index ON categories (parent_id);
CREATE INDEX choice_answers_activity_id_user_id_index ON choice_answers (activity_id, user_id);
CREATE INDEX choice_answers_user_id_index ON choice_answers (user_id);
CREATE INDEX choice_options_activity_id_position_index ON choice_options (activity_id, "position");
CREATE INDEX cohort_members_added_by_index ON cohort_members (added_by);
CREATE INDEX cohort_members_user_id_index ON cohort_members (user_id);
CREATE INDEX contacts_contact_id_index ON contacts (contact_id);
CREATE INDEX conversation_members_cleared_id_index ON conversation_members (cleared_id);
CREATE INDEX conversation_members_last_read_id_index ON conversation_members (last_read_id);
CREATE INDEX conversation_members_user_id_index ON conversation_members (user_id);
CREATE INDEX conversations_last_message_at_index ON conversations (last_message_at);
CREATE INDEX course_copies_source_id_index ON course_copies (source_id);
CREATE INDEX course_copies_target_id_index ON course_copies (target_id);
CREATE INDEX course_copies_user_id_index ON course_copies (user_id);
CREATE INDEX course_user_flags_course_id_index ON course_user_flags (course_id);
CREATE INDEX courses_category_id_index ON courses (category_id);
CREATE INDEX courses_default_grouping_id_index ON courses (default_grouping_id);
CREATE INDEX dashboard_blocks_user_id_region_position_index ON dashboard_blocks (user_id, region, "position");
CREATE INDEX data_requests_handled_by_index ON data_requests (handled_by);
CREATE INDEX data_requests_requested_by_index ON data_requests (requested_by);
CREATE INDEX data_requests_status_created_at_index ON data_requests (status, created_at);
CREATE INDEX data_requests_user_id_index ON data_requests (user_id);
CREATE INDEX discussion_stars_user_id_index ON discussion_stars (user_id);
CREATE INDEX discussion_subscriptions_user_id_index ON discussion_subscriptions (user_id);
CREATE INDEX discussions_activity_id_is_pinned_last_post_at_index ON discussions (activity_id, is_pinned, last_post_at);
CREATE INDEX discussions_group_id_index ON discussions (group_id);
CREATE INDEX discussions_user_id_index ON discussions (user_id);
CREATE INDEX enrolment_methods_course_id_position_index ON enrolment_methods (course_id, "position");
CREATE INDEX enrolments_enrolled_by_index ON enrolments (enrolled_by);
CREATE INDEX enrolments_method_id_index ON enrolments (method_id);
CREATE INDEX enrolments_user_id_index ON enrolments (user_id);
CREATE INDEX feedback_answers_feedback_item_id_index ON feedback_answers (feedback_item_id);
CREATE INDEX feedback_items_activity_id_position_index ON feedback_items (activity_id, "position");
CREATE INDEX feedback_respondents_user_id_index ON feedback_respondents (user_id);
CREATE INDEX feedback_responses_user_id_index ON feedback_responses (user_id);
CREATE INDEX feedback_templates_course_id_index ON feedback_templates (course_id);
CREATE INDEX feedback_templates_user_id_index ON feedback_templates (user_id);
CREATE INDEX files_attachable_type_attachable_id_index ON files (attachable_type, attachable_id);
CREATE INDEX files_uploaded_by_index ON files (uploaded_by);
CREATE INDEX forum_subscriptions_user_id_index ON forum_subscriptions (user_id);
CREATE INDEX glossary_category_entry_glossary_entry_id_index ON glossary_category_entry (glossary_entry_id);
CREATE INDEX glossary_comments_glossary_entry_id_index ON glossary_comments (glossary_entry_id);
CREATE INDEX glossary_comments_user_id_index ON glossary_comments (user_id);
CREATE INDEX glossary_entries_activity_id_is_approved_sort_key_index ON glossary_entries (activity_id, is_approved, sort_key);
CREATE INDEX glossary_entries_user_id_index ON glossary_entries (user_id);
CREATE INDEX grade_categories_course_id_position_index ON grade_categories (course_id, "position");
CREATE INDEX grade_categories_parent_id_index ON grade_categories (parent_id);
CREATE INDEX grade_items_category_id_index ON grade_items (category_id);
CREATE INDEX grade_items_course_id_position_index ON grade_items (course_id, "position");
CREATE INDEX grade_items_scale_id_index ON grade_items (scale_id);
CREATE INDEX grade_letters_course_id_index ON grade_letters (course_id);
CREATE INDEX grades_graded_by_index ON grades (graded_by);
CREATE INDEX grades_hidden_until_index ON grades (hidden_until);
CREATE INDEX grades_user_id_index ON grades (user_id);
CREATE INDEX grading_comments_grading_form_id_index ON grading_comments (grading_form_id);
CREATE INDEX grading_criteria_grading_form_id_index ON grading_criteria (grading_form_id);
CREATE INDEX grading_levels_grading_criterion_id_index ON grading_levels (grading_criterion_id);
CREATE INDEX grading_results_grading_criterion_id_index ON grading_results (grading_criterion_id);
CREATE INDEX grading_results_grading_level_id_index ON grading_results (grading_level_id);
CREATE INDEX group_members_user_id_index ON group_members (user_id);
CREATE INDEX grouping_groups_group_id_index ON grouping_groups (group_id);
CREATE INDEX lesson_answers_lesson_attempt_id_lesson_page_id_index ON lesson_answers (lesson_attempt_id, lesson_page_id);
CREATE INDEX lesson_answers_lesson_page_id_index ON lesson_answers (lesson_page_id);
CREATE INDEX lesson_answers_marked_by_index ON lesson_answers (marked_by);
CREATE INDEX lesson_attempts_finished_at_index ON lesson_attempts (finished_at);
CREATE INDEX lesson_attempts_lesson_page_id_index ON lesson_attempts (lesson_page_id);
CREATE INDEX lesson_attempts_user_id_index ON lesson_attempts (user_id);
CREATE INDEX lesson_pages_activity_id_position_index ON lesson_pages (activity_id, "position");
CREATE INDEX lessons_next_activity_id_index ON lessons (next_activity_id);
CREATE INDEX lti_activities_lti_tool_id_index ON lti_activities (lti_tool_id);
CREATE INDEX lti_tools_course_id_index ON lti_tools (course_id);
CREATE INDEX message_deletions_user_id_index ON message_deletions (user_id);
CREATE INDEX messages_conversation_id_id_index ON messages (conversation_id, id);
CREATE INDEX messages_sender_id_index ON messages (sender_id);
CREATE INDEX notifications_notifiable_type_notifiable_id_index ON notifications (notifiable_type, notifiable_id);
CREATE INDEX outcomes_course_id_index ON outcomes (course_id);
CREATE INDEX outcomes_scale_id_index ON outcomes (scale_id);
CREATE INDEX policy_agreements_user_id_index ON policy_agreements (user_id);
CREATE INDEX post_ratings_user_id_index ON post_ratings (user_id);
CREATE INDEX post_reads_user_id_index ON post_reads (user_id);
CREATE INDEX posts_discussion_id_created_at_index ON posts (discussion_id, created_at);
CREATE INDEX posts_edited_by_index ON posts (edited_by);
CREATE INDEX posts_parent_id_index ON posts (parent_id);
CREATE INDEX posts_private_to_user_id_index ON posts (private_to_user_id);
CREATE INDEX posts_user_id_index ON posts (user_id);
CREATE INDEX private_folder_files_folder_id_index ON private_folder_files (folder_id);
CREATE INDEX private_folders_parent_id_index ON private_folders (parent_id);
CREATE INDEX private_folders_user_id_index ON private_folders (user_id);
CREATE INDEX profile_values_user_id_index ON profile_values (user_id);
CREATE INDEX question_categories_course_id_index ON question_categories (course_id);
CREATE INDEX question_categories_parent_id_index ON question_categories (parent_id);
CREATE INDEX question_tags_tag_index ON question_tags (tag);
CREATE INDEX question_versions_created_by_index ON question_versions (created_by);
CREATE INDEX questions_category_id_index ON questions (category_id);
CREATE INDEX questions_created_by_index ON questions (created_by);
CREATE INDEX quiz_answers_marked_by_index ON quiz_answers (marked_by);
CREATE INDEX quiz_answers_question_id_index ON quiz_answers (question_id);
CREATE INDEX quiz_attempts_status_expires_at_index ON quiz_attempts (status, expires_at);
CREATE INDEX quiz_attempts_user_id_index ON quiz_attempts (user_id);
CREATE INDEX quiz_feedback_bands_activity_id_index ON quiz_feedback_bands (activity_id);
CREATE INDEX quiz_overrides_group_id_index ON quiz_overrides (group_id);
CREATE INDEX quiz_overrides_user_id_index ON quiz_overrides (user_id);
CREATE INDEX quiz_questions_activity_id_position_index ON quiz_questions (activity_id, "position");
CREATE INDEX quiz_sections_activity_id_position_index ON quiz_sections (activity_id, "position");
CREATE INDEX quiz_slots_activity_id_position_index ON quiz_slots (activity_id, "position");
CREATE INDEX quiz_slots_question_id_index ON quiz_slots (question_id);
CREATE INDEX quiz_slots_random_category_id_index ON quiz_slots (random_category_id);
CREATE INDEX quiz_slots_section_id_index ON quiz_slots (section_id);
CREATE INDEX recent_items_activity_id_index ON recent_items (activity_id);
CREATE INDEX recent_items_user_id_visited_at_index ON recent_items (user_id, visited_at);
CREATE INDEX record_comments_record_id_index ON record_comments (record_id);
CREATE INDEX record_comments_user_id_index ON record_comments (user_id);
CREATE INDEX record_fields_activity_id_position_index ON record_fields (activity_id, "position");
CREATE INDEX record_values_record_field_id_index ON record_values (record_field_id);
CREATE INDEX records_activity_id_is_approved_created_at_index ON records (activity_id, is_approved, created_at);
CREATE INDEX records_group_id_index ON records (group_id);
CREATE INDEX records_user_id_index ON records (user_id);
CREATE INDEX scales_course_id_index ON scales (course_id);
CREATE INDEX scheduled_runs_task_started_at_index ON scheduled_runs (task, started_at);
CREATE INDEX sections_course_id_position_index ON sections (course_id, "position");
CREATE INDEX submission_comments_submission_id_index ON submission_comments (submission_id);
CREATE INDEX submission_comments_user_id_index ON submission_comments (user_id);
CREATE INDEX submissions_activity_id_status_index ON submissions (activity_id, status);
CREATE INDEX submissions_group_id_index ON submissions (group_id);
CREATE INDEX submissions_held_by_index ON submissions (held_by);
CREATE INDEX submissions_marker_id_index ON submissions (marker_id);
CREATE INDEX submissions_user_id_index ON submissions (user_id);
CREATE INDEX wiki_comments_user_id_index ON wiki_comments (user_id);
CREATE INDEX wiki_comments_wiki_page_id_index ON wiki_comments (wiki_page_id);
CREATE INDEX wiki_pages_group_id_index ON wiki_pages (group_id);
CREATE INDEX wiki_pages_locked_by_index ON wiki_pages (locked_by);
CREATE INDEX wiki_pages_user_id_index ON wiki_pages (user_id);
CREATE INDEX wiki_versions_user_id_index ON wiki_versions (user_id);
CREATE INDEX workshop_assessments_overridden_by_index ON workshop_assessments (overridden_by);
CREATE INDEX workshop_assessments_user_id_index ON workshop_assessments (user_id);
CREATE INDEX workshop_criteria_activity_id_position_index ON workshop_criteria (activity_id, "position");
CREATE INDEX workshop_levels_workshop_criterion_id_index ON workshop_levels (workshop_criterion_id);
CREATE INDEX workshop_scores_workshop_criterion_id_index ON workshop_scores (workshop_criterion_id);
CREATE INDEX workshop_scores_workshop_level_id_index ON workshop_scores (workshop_level_id);
CREATE INDEX workshop_submissions_overridden_by_index ON workshop_submissions (overridden_by);
CREATE INDEX workshop_submissions_user_id_index ON workshop_submissions (user_id);
CREATE INDEX workshops_assessment_item_id_index ON workshops (assessment_item_id);
CREATE INDEX workshops_phase_auto_switch_index ON workshops (phase, auto_switch);

ALTER TABLE activities ADD CONSTRAINT activities_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE activities ADD CONSTRAINT activities_grouping_id_foreign FOREIGN KEY (grouping_id) REFERENCES groupings(id) ON DELETE RESTRICT;
ALTER TABLE activities ADD CONSTRAINT activities_section_id_course_id_foreign FOREIGN KEY (section_id, course_id) REFERENCES sections(id, course_id) ON DELETE RESTRICT;
ALTER TABLE activity_completions ADD CONSTRAINT activity_completions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE activity_completions ADD CONSTRAINT activity_completions_set_by_foreign FOREIGN KEY (set_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE activity_completions ADD CONSTRAINT activity_completions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE activity_outcome ADD CONSTRAINT activity_outcome_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE activity_outcome ADD CONSTRAINT activity_outcome_outcome_id_foreign FOREIGN KEY (outcome_id) REFERENCES outcomes(id) ON DELETE RESTRICT;
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES assignments(activity_id) ON DELETE RESTRICT;
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE assignment_overrides ADD CONSTRAINT assignment_overrides_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE assignment_participants ADD CONSTRAINT assignment_participants_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES assignments(activity_id) ON DELETE RESTRICT;
ALTER TABLE assignment_participants ADD CONSTRAINT assignment_participants_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE assignments ADD CONSTRAINT assignments_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE backups ADD CONSTRAINT backups_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE backups ADD CONSTRAINT backups_created_by_foreign FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_awarded_by_foreign FOREIGN KEY (awarded_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_badge_id_foreign FOREIGN KEY (badge_id) REFERENCES badges(id) ON DELETE RESTRICT;
ALTER TABLE badge_awards ADD CONSTRAINT badge_awards_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE badges ADD CONSTRAINT badges_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE badges ADD CONSTRAINT badges_created_by_foreign FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE blocked_users ADD CONSTRAINT blocked_users_blocked_id_foreign FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE blocked_users ADD CONSTRAINT blocked_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE book_chapters ADD CONSTRAINT book_chapters_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES books(activity_id) ON DELETE RESTRICT;
ALTER TABLE books ADD CONSTRAINT books_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_subscription_id_foreign FOREIGN KEY (subscription_id) REFERENCES calendar_subscriptions(id) ON DELETE RESTRICT;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE calendar_subscriptions ADD CONSTRAINT calendar_subscriptions_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE calendar_subscriptions ADD CONSTRAINT calendar_subscriptions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE categories ADD CONSTRAINT categories_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE RESTRICT;
ALTER TABLE choice_answers ADD CONSTRAINT choice_answers_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES choices(activity_id) ON DELETE RESTRICT;
ALTER TABLE choice_answers ADD CONSTRAINT choice_answers_choice_option_id_foreign FOREIGN KEY (choice_option_id) REFERENCES choice_options(id) ON DELETE RESTRICT;
ALTER TABLE choice_answers ADD CONSTRAINT choice_answers_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE choice_options ADD CONSTRAINT choice_options_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES choices(activity_id) ON DELETE RESTRICT;
ALTER TABLE choices ADD CONSTRAINT choices_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE cohort_members ADD CONSTRAINT cohort_members_added_by_foreign FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE cohort_members ADD CONSTRAINT cohort_members_cohort_id_foreign FOREIGN KEY (cohort_id) REFERENCES cohorts(id) ON DELETE RESTRICT;
ALTER TABLE cohort_members ADD CONSTRAINT cohort_members_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE contacts ADD CONSTRAINT contacts_contact_id_foreign FOREIGN KEY (contact_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE contacts ADD CONSTRAINT contacts_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_cleared_id_foreign FOREIGN KEY (cleared_id) REFERENCES messages(id) ON DELETE RESTRICT;
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_conversation_id_foreign FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE RESTRICT;
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_last_read_id_foreign FOREIGN KEY (last_read_id) REFERENCES messages(id) ON DELETE RESTRICT;
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE conversations ADD CONSTRAINT conversations_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE course_copies ADD CONSTRAINT course_copies_source_id_foreign FOREIGN KEY (source_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE course_copies ADD CONSTRAINT course_copies_target_id_foreign FOREIGN KEY (target_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE course_copies ADD CONSTRAINT course_copies_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE course_user_flags ADD CONSTRAINT course_user_flags_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE course_user_flags ADD CONSTRAINT course_user_flags_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE courses ADD CONSTRAINT courses_category_id_foreign FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT;
ALTER TABLE courses ADD CONSTRAINT courses_default_grouping_id_foreign FOREIGN KEY (default_grouping_id) REFERENCES groupings(id) ON DELETE RESTRICT;
ALTER TABLE dashboard_blocks ADD CONSTRAINT dashboard_blocks_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE data_requests ADD CONSTRAINT data_requests_handled_by_foreign FOREIGN KEY (handled_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE data_requests ADD CONSTRAINT data_requests_requested_by_foreign FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE data_requests ADD CONSTRAINT data_requests_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE discussion_stars ADD CONSTRAINT discussion_stars_discussion_id_foreign FOREIGN KEY (discussion_id) REFERENCES discussions(id) ON DELETE RESTRICT;
ALTER TABLE discussion_stars ADD CONSTRAINT discussion_stars_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE discussion_subscriptions ADD CONSTRAINT discussion_subscriptions_discussion_id_foreign FOREIGN KEY (discussion_id) REFERENCES discussions(id) ON DELETE RESTRICT;
ALTER TABLE discussion_subscriptions ADD CONSTRAINT discussion_subscriptions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE discussions ADD CONSTRAINT discussions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES forums(activity_id) ON DELETE RESTRICT;
ALTER TABLE discussions ADD CONSTRAINT discussions_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE discussions ADD CONSTRAINT discussions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE enrolment_methods ADD CONSTRAINT enrolment_methods_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_enrolled_by_foreign FOREIGN KEY (enrolled_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_method_id_foreign FOREIGN KEY (method_id) REFERENCES enrolment_methods(id) ON DELETE RESTRICT;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE feedback_answers ADD CONSTRAINT feedback_answers_feedback_item_id_foreign FOREIGN KEY (feedback_item_id) REFERENCES feedback_items(id) ON DELETE RESTRICT;
ALTER TABLE feedback_answers ADD CONSTRAINT feedback_answers_feedback_response_id_foreign FOREIGN KEY (feedback_response_id) REFERENCES feedback_responses(id) ON DELETE RESTRICT;
ALTER TABLE feedback_items ADD CONSTRAINT feedback_items_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES feedbacks(activity_id) ON DELETE RESTRICT;
ALTER TABLE feedback_respondents ADD CONSTRAINT feedback_respondents_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES feedbacks(activity_id) ON DELETE RESTRICT;
ALTER TABLE feedback_respondents ADD CONSTRAINT feedback_respondents_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE feedback_responses ADD CONSTRAINT feedback_responses_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES feedbacks(activity_id) ON DELETE RESTRICT;
ALTER TABLE feedback_responses ADD CONSTRAINT feedback_responses_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE feedback_templates ADD CONSTRAINT feedback_templates_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE feedback_templates ADD CONSTRAINT feedback_templates_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE feedbacks ADD CONSTRAINT feedbacks_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE file_resources ADD CONSTRAINT file_resources_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE files ADD CONSTRAINT files_uploaded_by_foreign FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE folders ADD CONSTRAINT folders_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE forum_subscriptions ADD CONSTRAINT forum_subscriptions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES forums(activity_id) ON DELETE RESTRICT;
ALTER TABLE forum_subscriptions ADD CONSTRAINT forum_subscriptions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE forums ADD CONSTRAINT forums_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE glossaries ADD CONSTRAINT glossaries_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE glossary_aliases ADD CONSTRAINT glossary_aliases_glossary_entry_id_foreign FOREIGN KEY (glossary_entry_id) REFERENCES glossary_entries(id) ON DELETE RESTRICT;
ALTER TABLE glossary_categories ADD CONSTRAINT glossary_categories_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES glossaries(activity_id) ON DELETE RESTRICT;
ALTER TABLE glossary_category_entry ADD CONSTRAINT glossary_category_entry_glossary_category_id_foreign FOREIGN KEY (glossary_category_id) REFERENCES glossary_categories(id) ON DELETE RESTRICT;
ALTER TABLE glossary_category_entry ADD CONSTRAINT glossary_category_entry_glossary_entry_id_foreign FOREIGN KEY (glossary_entry_id) REFERENCES glossary_entries(id) ON DELETE RESTRICT;
ALTER TABLE glossary_comments ADD CONSTRAINT glossary_comments_glossary_entry_id_foreign FOREIGN KEY (glossary_entry_id) REFERENCES glossary_entries(id) ON DELETE RESTRICT;
ALTER TABLE glossary_comments ADD CONSTRAINT glossary_comments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE glossary_entries ADD CONSTRAINT glossary_entries_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES glossaries(activity_id) ON DELETE RESTRICT;
ALTER TABLE glossary_entries ADD CONSTRAINT glossary_entries_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE grade_categories ADD CONSTRAINT grade_categories_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE grade_categories ADD CONSTRAINT grade_categories_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES grade_categories(id) ON DELETE RESTRICT;
ALTER TABLE grade_items ADD CONSTRAINT grade_items_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE grade_items ADD CONSTRAINT grade_items_category_id_foreign FOREIGN KEY (category_id) REFERENCES grade_categories(id) ON DELETE RESTRICT;
ALTER TABLE grade_items ADD CONSTRAINT grade_items_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE grade_items ADD CONSTRAINT grade_items_scale_id_foreign FOREIGN KEY (scale_id) REFERENCES scales(id) ON DELETE RESTRICT;
ALTER TABLE grade_letters ADD CONSTRAINT grade_letters_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE grades ADD CONSTRAINT grades_grade_item_id_foreign FOREIGN KEY (grade_item_id) REFERENCES grade_items(id) ON DELETE RESTRICT;
ALTER TABLE grades ADD CONSTRAINT grades_graded_by_foreign FOREIGN KEY (graded_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE grades ADD CONSTRAINT grades_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE grading_comments ADD CONSTRAINT grading_comments_grading_form_id_foreign FOREIGN KEY (grading_form_id) REFERENCES grading_forms(id) ON DELETE RESTRICT;
ALTER TABLE grading_criteria ADD CONSTRAINT grading_criteria_grading_form_id_foreign FOREIGN KEY (grading_form_id) REFERENCES grading_forms(id) ON DELETE RESTRICT;
ALTER TABLE grading_forms ADD CONSTRAINT grading_forms_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE grading_levels ADD CONSTRAINT grading_levels_grading_criterion_id_foreign FOREIGN KEY (grading_criterion_id) REFERENCES grading_criteria(id) ON DELETE RESTRICT;
ALTER TABLE grading_results ADD CONSTRAINT grading_results_grading_criterion_id_foreign FOREIGN KEY (grading_criterion_id) REFERENCES grading_criteria(id) ON DELETE RESTRICT;
ALTER TABLE grading_results ADD CONSTRAINT grading_results_grading_level_id_foreign FOREIGN KEY (grading_level_id) REFERENCES grading_levels(id) ON DELETE RESTRICT;
ALTER TABLE grading_results ADD CONSTRAINT grading_results_submission_id_foreign FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE RESTRICT;
ALTER TABLE group_members ADD CONSTRAINT group_members_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE group_members ADD CONSTRAINT group_members_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE grouping_groups ADD CONSTRAINT grouping_groups_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE grouping_groups ADD CONSTRAINT grouping_groups_grouping_id_foreign FOREIGN KEY (grouping_id) REFERENCES groupings(id) ON DELETE RESTRICT;
ALTER TABLE groupings ADD CONSTRAINT groupings_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE groups ADD CONSTRAINT groups_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE lesson_answers ADD CONSTRAINT lesson_answers_lesson_attempt_id_foreign FOREIGN KEY (lesson_attempt_id) REFERENCES lesson_attempts(id) ON DELETE RESTRICT;
ALTER TABLE lesson_answers ADD CONSTRAINT lesson_answers_lesson_page_id_foreign FOREIGN KEY (lesson_page_id) REFERENCES lesson_pages(id) ON DELETE RESTRICT;
ALTER TABLE lesson_answers ADD CONSTRAINT lesson_answers_marked_by_foreign FOREIGN KEY (marked_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE lesson_attempts ADD CONSTRAINT lesson_attempts_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES lessons(activity_id) ON DELETE RESTRICT;
ALTER TABLE lesson_attempts ADD CONSTRAINT lesson_attempts_lesson_page_id_foreign FOREIGN KEY (lesson_page_id) REFERENCES lesson_pages(id) ON DELETE RESTRICT;
ALTER TABLE lesson_attempts ADD CONSTRAINT lesson_attempts_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE lesson_pages ADD CONSTRAINT lesson_pages_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES lessons(activity_id) ON DELETE RESTRICT;
ALTER TABLE lessons ADD CONSTRAINT lessons_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE lessons ADD CONSTRAINT lessons_next_activity_id_foreign FOREIGN KEY (next_activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE links ADD CONSTRAINT links_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE lti_activities ADD CONSTRAINT lti_activities_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE lti_activities ADD CONSTRAINT lti_activities_lti_tool_id_foreign FOREIGN KEY (lti_tool_id) REFERENCES lti_tools(id) ON DELETE RESTRICT;
ALTER TABLE lti_tools ADD CONSTRAINT lti_tools_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE message_deletions ADD CONSTRAINT message_deletions_message_id_foreign FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE RESTRICT;
ALTER TABLE message_deletions ADD CONSTRAINT message_deletions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE messages ADD CONSTRAINT messages_conversation_id_foreign FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE RESTRICT;
ALTER TABLE messages ADD CONSTRAINT messages_sender_id_foreign FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE outcomes ADD CONSTRAINT outcomes_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE outcomes ADD CONSTRAINT outcomes_scale_id_foreign FOREIGN KEY (scale_id) REFERENCES scales(id) ON DELETE RESTRICT;
ALTER TABLE pages ADD CONSTRAINT pages_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE policy_agreements ADD CONSTRAINT policy_agreements_policy_id_foreign FOREIGN KEY (policy_id) REFERENCES policies(id) ON DELETE RESTRICT;
ALTER TABLE policy_agreements ADD CONSTRAINT policy_agreements_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE post_ratings ADD CONSTRAINT post_ratings_post_id_foreign FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE RESTRICT;
ALTER TABLE post_ratings ADD CONSTRAINT post_ratings_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE post_reads ADD CONSTRAINT post_reads_post_id_foreign FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE RESTRICT;
ALTER TABLE post_reads ADD CONSTRAINT post_reads_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE posts ADD CONSTRAINT posts_discussion_id_foreign FOREIGN KEY (discussion_id) REFERENCES discussions(id) ON DELETE RESTRICT;
ALTER TABLE posts ADD CONSTRAINT posts_edited_by_foreign FOREIGN KEY (edited_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE posts ADD CONSTRAINT posts_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES posts(id) ON DELETE RESTRICT;
ALTER TABLE posts ADD CONSTRAINT posts_private_to_user_id_foreign FOREIGN KEY (private_to_user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE posts ADD CONSTRAINT posts_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE private_folder_files ADD CONSTRAINT private_folder_files_file_id_foreign FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE RESTRICT;
ALTER TABLE private_folder_files ADD CONSTRAINT private_folder_files_folder_id_foreign FOREIGN KEY (folder_id) REFERENCES private_folders(id) ON DELETE RESTRICT;
ALTER TABLE private_folders ADD CONSTRAINT private_folders_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES private_folders(id) ON DELETE RESTRICT;
ALTER TABLE private_folders ADD CONSTRAINT private_folders_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE profile_values ADD CONSTRAINT profile_values_profile_field_id_foreign FOREIGN KEY (profile_field_id) REFERENCES profile_fields(id) ON DELETE RESTRICT;
ALTER TABLE profile_values ADD CONSTRAINT profile_values_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE question_categories ADD CONSTRAINT question_categories_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE question_categories ADD CONSTRAINT question_categories_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES question_categories(id) ON DELETE RESTRICT;
ALTER TABLE question_tags ADD CONSTRAINT question_tags_question_id_foreign FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT;
ALTER TABLE question_versions ADD CONSTRAINT question_versions_created_by_foreign FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE question_versions ADD CONSTRAINT question_versions_question_id_foreign FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT;
ALTER TABLE questions ADD CONSTRAINT questions_category_id_foreign FOREIGN KEY (category_id) REFERENCES question_categories(id) ON DELETE RESTRICT;
ALTER TABLE questions ADD CONSTRAINT questions_created_by_foreign FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE quiz_answers ADD CONSTRAINT quiz_answers_marked_by_foreign FOREIGN KEY (marked_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE quiz_answers ADD CONSTRAINT quiz_answers_question_id_foreign FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT;
ALTER TABLE quiz_answers ADD CONSTRAINT quiz_answers_quiz_attempt_id_foreign FOREIGN KEY (quiz_attempt_id) REFERENCES quiz_attempts(id) ON DELETE RESTRICT;
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE quiz_feedback_bands ADD CONSTRAINT quiz_feedback_bands_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE quiz_overrides ADD CONSTRAINT quiz_overrides_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_sections ADD CONSTRAINT quiz_sections_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_slots ADD CONSTRAINT quiz_slots_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES quizzes(activity_id) ON DELETE RESTRICT;
ALTER TABLE quiz_slots ADD CONSTRAINT quiz_slots_question_id_foreign FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT;
ALTER TABLE quiz_slots ADD CONSTRAINT quiz_slots_random_category_id_foreign FOREIGN KEY (random_category_id) REFERENCES question_categories(id) ON DELETE RESTRICT;
ALTER TABLE quiz_slots ADD CONSTRAINT quiz_slots_section_id_foreign FOREIGN KEY (section_id) REFERENCES quiz_sections(id) ON DELETE RESTRICT;
ALTER TABLE quizzes ADD CONSTRAINT quizzes_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE recent_items ADD CONSTRAINT recent_items_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE recent_items ADD CONSTRAINT recent_items_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE record_comments ADD CONSTRAINT record_comments_record_id_foreign FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE RESTRICT;
ALTER TABLE record_comments ADD CONSTRAINT record_comments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE record_fields ADD CONSTRAINT record_fields_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES record_sets(activity_id) ON DELETE RESTRICT;
ALTER TABLE record_sets ADD CONSTRAINT record_sets_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE record_values ADD CONSTRAINT record_values_record_field_id_foreign FOREIGN KEY (record_field_id) REFERENCES record_fields(id) ON DELETE RESTRICT;
ALTER TABLE record_values ADD CONSTRAINT record_values_record_id_foreign FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE RESTRICT;
ALTER TABLE records ADD CONSTRAINT records_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES record_sets(activity_id) ON DELETE RESTRICT;
ALTER TABLE records ADD CONSTRAINT records_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE records ADD CONSTRAINT records_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE scales ADD CONSTRAINT scales_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE sections ADD CONSTRAINT sections_course_id_foreign FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT;
ALTER TABLE sections ADD CONSTRAINT sections_parent_activity_id_foreign FOREIGN KEY (parent_activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE submission_comments ADD CONSTRAINT submission_comments_submission_id_foreign FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE RESTRICT;
ALTER TABLE submission_comments ADD CONSTRAINT submission_comments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE submissions ADD CONSTRAINT submissions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES assignments(activity_id) ON DELETE RESTRICT;
ALTER TABLE submissions ADD CONSTRAINT submissions_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE submissions ADD CONSTRAINT submissions_held_by_foreign FOREIGN KEY (held_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE submissions ADD CONSTRAINT submissions_marker_id_foreign FOREIGN KEY (marker_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE submissions ADD CONSTRAINT submissions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE wiki_comments ADD CONSTRAINT wiki_comments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE wiki_comments ADD CONSTRAINT wiki_comments_wiki_page_id_foreign FOREIGN KEY (wiki_page_id) REFERENCES wiki_pages(id) ON DELETE RESTRICT;
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES wikis(activity_id) ON DELETE RESTRICT;
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_group_id_foreign FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT;
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_locked_by_foreign FOREIGN KEY (locked_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE wiki_pages ADD CONSTRAINT wiki_pages_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE wiki_versions ADD CONSTRAINT wiki_versions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE wiki_versions ADD CONSTRAINT wiki_versions_wiki_page_id_foreign FOREIGN KEY (wiki_page_id) REFERENCES wiki_pages(id) ON DELETE RESTRICT;
ALTER TABLE wikis ADD CONSTRAINT wikis_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE workshop_assessments ADD CONSTRAINT workshop_assessments_overridden_by_foreign FOREIGN KEY (overridden_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE workshop_assessments ADD CONSTRAINT workshop_assessments_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE workshop_assessments ADD CONSTRAINT workshop_assessments_workshop_submission_id_foreign FOREIGN KEY (workshop_submission_id) REFERENCES workshop_submissions(id) ON DELETE RESTRICT;
ALTER TABLE workshop_criteria ADD CONSTRAINT workshop_criteria_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES workshops(activity_id) ON DELETE RESTRICT;
ALTER TABLE workshop_levels ADD CONSTRAINT workshop_levels_workshop_criterion_id_foreign FOREIGN KEY (workshop_criterion_id) REFERENCES workshop_criteria(id) ON DELETE RESTRICT;
ALTER TABLE workshop_scores ADD CONSTRAINT workshop_scores_workshop_assessment_id_foreign FOREIGN KEY (workshop_assessment_id) REFERENCES workshop_assessments(id) ON DELETE RESTRICT;
ALTER TABLE workshop_scores ADD CONSTRAINT workshop_scores_workshop_criterion_id_foreign FOREIGN KEY (workshop_criterion_id) REFERENCES workshop_criteria(id) ON DELETE RESTRICT;
ALTER TABLE workshop_scores ADD CONSTRAINT workshop_scores_workshop_level_id_foreign FOREIGN KEY (workshop_level_id) REFERENCES workshop_levels(id) ON DELETE RESTRICT;
ALTER TABLE workshop_submissions ADD CONSTRAINT workshop_submissions_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES workshops(activity_id) ON DELETE RESTRICT;
ALTER TABLE workshop_submissions ADD CONSTRAINT workshop_submissions_overridden_by_foreign FOREIGN KEY (overridden_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE workshop_submissions ADD CONSTRAINT workshop_submissions_user_id_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE workshops ADD CONSTRAINT workshops_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE RESTRICT;
ALTER TABLE workshops ADD CONSTRAINT workshops_assessment_item_id_foreign FOREIGN KEY (assessment_item_id) REFERENCES grade_items(id) ON DELETE RESTRICT;
