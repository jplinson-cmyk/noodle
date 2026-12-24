// Written by types-make.ts. Do not edit.
import type { ColumnType, Generated } from 'kysely'

/** Read as a value, written as text: JSON.stringify(value). An array given as it is would become a list of PostgreSQL. */
type Json<Read, Write> = ColumnType<Read, Write, Write>

export type DB = {
  activities: {
    id: Generated<number>
    course_id: number
    section_id: number
    type: string
    title: string
    intro: string | null
    position: number
    is_visible: Generated<boolean>
    opens_at: Date | null
    due_at: Date | null
    closes_at: Date | null
    completion_rule: Generated<string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    group_mode: Generated<string>
    grouping_id: number | null
    indent: Generated<number>
    show_description: Generated<boolean>
    expected_completion_at: Date | null
    availability: Json<unknown, string | null>
  }
  activity_completions: {
    id: Generated<number>
    activity_id: number
    user_id: number
    completed_at: Date
    set_by: number | null
  }
  activity_outcome: {
    id: Generated<number>
    outcome_id: number
    activity_id: number
  }
  assignment_overrides: {
    id: Generated<number>
    activity_id: number
    user_id: number | null
    group_id: number | null
    opens_at: Date | null
    due_at: Date | null
    closes_at: Date | null
    max_attempts: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  assignment_participants: {
    id: Generated<number>
    activity_id: number
    user_id: number
    number: number
  }
  assignments: {
    activity_id: number
    accepts_text: Generated<boolean>
    accepts_files: Generated<boolean>
    max_files: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    remind_at: Date | null
    word_limit: number | null
    max_file_mb: number | null
    file_types: string | null
    require_submit: Generated<boolean>
    require_statement: Generated<boolean>
    max_attempts: number | null
    reopen: Generated<string>
    notify_graders: Generated<boolean>
    notify_late: Generated<boolean>
    notify_students: Generated<boolean>
    blind: Generated<boolean>
    revealed_at: Date | null
    workflow: Generated<boolean>
    allocation: Generated<boolean>
    hide_grader: Generated<boolean>
    feedback_comments: Generated<boolean>
    feedback_files: Generated<boolean>
    offline_worksheet: Generated<boolean>
    grading_method: Generated<string>
    team_submission: Generated<boolean>
    team_require_group: Generated<boolean>
    team_all_submit: Generated<boolean>
  }
  audit_events: {
    id: Generated<number>
    name: string
    user_id: number | null
    course_id: number | null
    subject_type: string | null
    subject_id: number | null
    data: Json<unknown, string | null>
    ip_address: string | null
    created_at: Generated<Date>
  }
  backups: {
    id: Generated<number>
    course_id: number
    created_by: number | null
    path: string | null
    size: number | null
    status: Generated<string>
    options: Json<unknown, string | null>
    error: string | null
    created_at: Generated<Date | null>
    finished_at: Date | null
  }
  badge_awards: {
    id: Generated<number>
    badge_id: number
    user_id: number
    awarded_by: number | null
    awarded_at: Date
    is_public: Generated<boolean>
    hash: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  badges: {
    id: Generated<number>
    course_id: number | null
    name: string
    description: string
    status: Generated<string>
    criteria: Json<unknown, string | null>
    message_subject: string | null
    message_body: string | null
    created_by: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    tags: Json<unknown, string | null>
  }
  blocked_users: {
    id: Generated<number>
    user_id: number
    blocked_id: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  book_chapters: {
    id: Generated<number>
    activity_id: number
    title: string
    body: string
    position: number
    is_subchapter: Generated<boolean>
    is_hidden: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  books: {
    activity_id: number
    numbering: Generated<string>
    custom_titles: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  calendar_events: {
    id: Generated<number>
    type: string
    user_id: number
    course_id: number | null
    title: string
    description: string | null
    location: string | null
    starts_at: Date
    ends_at: Date | null
    series: string | null
    subscription_id: number | null
    uid: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    group_id: number | null
  }
  calendar_subscriptions: {
    id: Generated<number>
    user_id: number
    course_id: number | null
    type: string
    name: string
    url: string | null
    interval_minutes: Generated<number>
    last_synced_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  categories: {
    id: Generated<number>
    parent_id: number | null
    name: string
    position: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    visible: Generated<boolean>
    idnumber: string | null
    description: string | null
  }
  choice_answers: {
    id: Generated<number>
    activity_id: number
    choice_option_id: number
    user_id: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  choice_options: {
    id: Generated<number>
    activity_id: number
    text: string
    max_answers: Generated<number>
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  choices: {
    activity_id: number
    layout: Generated<string>
    allow_update: Generated<boolean>
    multiple: Generated<boolean>
    limit_answers: Generated<boolean>
    publish: Generated<string>
    show_names: Generated<boolean>
    show_unanswered: Generated<boolean>
    include_inactive: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  cohort_members: {
    id: Generated<number>
    cohort_id: number
    user_id: number
    added_by: number | null
    created_at: Generated<Date | null>
  }
  cohorts: {
    id: Generated<number>
    name: string
    code: string | null
    description: string | null
    visible: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  contacts: {
    id: Generated<number>
    user_id: number
    contact_id: number
    accepted_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  conversation_members: {
    id: Generated<number>
    conversation_id: number
    user_id: number
    last_read_id: number | null
    cleared_id: number | null
    is_starred: Generated<boolean>
    is_muted: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  conversations: {
    id: Generated<number>
    type: string
    pair_key: string | null
    group_id: number | null
    last_message_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  course_copies: {
    id: Generated<number>
    source_id: number
    target_id: number | null
    user_id: number
    status: Generated<string>
    settings: Json<unknown, string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  course_user_flags: {
    id: Generated<number>
    user_id: number
    course_id: number
    starred: Generated<boolean>
    hidden: Generated<boolean>
    last_accessed_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  courses: {
    id: Generated<number>
    category_id: number
    title: string
    code: string
    summary: string | null
    is_published: Generated<boolean>
    starts_at: Date | null
    ends_at: Date | null
    self_enrolment: Generated<boolean>
    enrolment_key: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    group_mode: Generated<string>
    group_mode_forced: Generated<boolean>
    default_grouping_id: number | null
    id_number: string | null
    format: Generated<string>
    format_options: Json<unknown, string | null>
    show_grades: Generated<boolean>
    show_dates: Generated<boolean>
    show_completion_conditions: Generated<boolean>
    completion_enabled: Generated<boolean>
    max_upload_mb: number | null
    completion_criteria: Json<unknown, string | null>
    hidden_by_category: Generated<boolean>
  }
  dashboard_blocks: {
    id: Generated<number>
    user_id: number
    type: string
    region: string
    position: number
    config: Json<unknown, string | null>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  data_requests: {
    id: Generated<number>
    user_id: number
    requested_by: number
    handled_by: number | null
    type: string
    status: Generated<string>
    note: string | null
    path: string | null
    completed_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  discussion_stars: {
    id: Generated<number>
    discussion_id: number
    user_id: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  discussion_subscriptions: {
    id: Generated<number>
    discussion_id: number
    user_id: number
    is_subscribed: boolean
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  discussions: {
    id: Generated<number>
    activity_id: number
    user_id: number
    title: string
    is_pinned: Generated<boolean>
    is_locked: Generated<boolean>
    last_post_at: Date
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    unlocked_at: Date | null
    display_from: Date | null
    display_until: Date | null
    group_id: number | null
  }
  enrolment_methods: {
    id: Generated<number>
    course_id: number
    type: string
    name: string | null
    enabled: Generated<boolean>
    position: Generated<number>
    settings: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  enrolments: {
    id: Generated<number>
    course_id: number
    user_id: number
    role: string
    ended_at: Date | null
    completed_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    status: Generated<string>
    starts_at: Date | null
    ends_at: Date | null
    last_accessed_at: Date | null
    method: Generated<string>
    method_enabled: Generated<boolean>
    expiry_warned_at: Date | null
    method_id: number | null
    enrolled_by: number | null
    self_completed_at: Date | null
    completed_activity_ids: Json<number[] | null, string | null>
  }
  feedback_answers: {
    id: Generated<number>
    feedback_response_id: number
    feedback_item_id: number
    value: Json<unknown, string | null>
  }
  feedback_items: {
    id: Generated<number>
    activity_id: number
    type: string
    prompt: string
    label: string | null
    is_required: Generated<boolean>
    options: Json<unknown, string | null>
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  feedback_respondents: {
    activity_id: number
    user_id: number
  }
  feedback_responses: {
    id: Generated<number>
    activity_id: number
    user_id: number | null
    number: number
    submitted_at: Date
  }
  feedback_templates: {
    id: Generated<number>
    course_id: number | null
    user_id: number
    title: string
    items: Json<unknown, string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  feedbacks: {
    activity_id: number
    is_anonymous: Generated<boolean>
    allows_many: Generated<boolean>
    notifies_staff: Generated<boolean>
    numbers_questions: Generated<boolean>
    shows_analysis: Generated<boolean>
    completion_message: string | null
    next_url: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  file_resources: {
    activity_id: number
    display: Generated<string>
    show_size: Generated<boolean>
    show_type: Generated<boolean>
    show_date: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  files: {
    id: Generated<number>
    attachable_type: string
    attachable_id: number
    collection: string
    disk: string
    path: string
    name: string
    mime: string
    size: number
    uploaded_by: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    folder: string | null
  }
  folders: {
    activity_id: number
    inline: Generated<boolean>
    show_expanded: Generated<boolean>
    show_download: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  forum_subscriptions: {
    id: Generated<number>
    activity_id: number
    user_id: number
    is_subscribed: boolean
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  forums: {
    activity_id: number
    students_can_start: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    type: Generated<string>
    max_attachment_kb: Generated<number>
    max_attachments: Generated<number>
    show_word_count: Generated<boolean>
    subscription_mode: Generated<string>
    read_tracking: Generated<string>
    block_period_days: Generated<number>
    block_threshold: Generated<number>
    warn_threshold: Generated<number>
    lock_after_days: number | null
    rating_roles: Generated<string>
    rating_aggregate: Generated<string>
    rating_max: Generated<number>
    rating_from: Date | null
    rating_to: Date | null
    grade_max: number | null
    completion_discussions: Generated<number>
    completion_replies: Generated<number>
    completion_posts: Generated<number>
  }
  glossaries: {
    activity_id: number
    approves_by_default: Generated<boolean>
    always_editable: Generated<boolean>
    allows_duplicates: Generated<boolean>
    allows_comments: Generated<boolean>
    auto_links: Generated<boolean>
    display_format: Generated<string>
    per_page: Generated<number>
    shows_alphabet: Generated<boolean>
    shows_all: Generated<boolean>
    shows_special: Generated<boolean>
    allows_print: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  glossary_aliases: {
    id: Generated<number>
    glossary_entry_id: number
    name: string
  }
  glossary_categories: {
    id: Generated<number>
    activity_id: number
    name: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  glossary_category_entry: {
    glossary_category_id: number
    glossary_entry_id: number
  }
  glossary_comments: {
    id: Generated<number>
    glossary_entry_id: number
    user_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  glossary_entries: {
    id: Generated<number>
    activity_id: number
    user_id: number
    concept: string
    sort_key: string
    definition: string
    is_approved: Generated<boolean>
    is_linked: Generated<boolean>
    is_case_sensitive: Generated<boolean>
    is_whole_word: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  grade_categories: {
    id: Generated<number>
    course_id: number
    parent_id: number | null
    name: string | null
    aggregation: Generated<string>
    exclude_empty: Generated<boolean>
    drop_lowest: Generated<number>
    keep_highest: Generated<number>
    max_points: Generated<number>
    weight: number | null
    extra_credit: Generated<boolean>
    display: string | null
    decimals: number | null
    position: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    min_points: Generated<number>
    pass_points: number | null
    is_visible: Generated<boolean>
    hidden_until: Date | null
    locked: Generated<boolean>
    hides_partial_total: Generated<boolean>
  }
  grade_items: {
    id: Generated<number>
    course_id: number
    activity_id: number | null
    title: string | null
    max_points: Generated<number>
    pass_points: number | null
    weight: number | null
    position: number
    is_visible: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    category_id: number | null
    scale_id: number | null
    type: Generated<string>
    extra_credit: Generated<boolean>
    locked: Generated<boolean>
    lock_after: Date | null
    hidden_until: Date | null
    display: string | null
    decimals: number | null
    id_number: string | null
    min_points: Generated<number>
    info: string | null
  }
  grade_letters: {
    id: Generated<number>
    course_id: number | null
    letter: string
    lower_percent: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  grades: {
    id: Generated<number>
    grade_item_id: number
    user_id: number
    points: number | null
    feedback: string | null
    graded_by: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    activity_points: number | null
    overridden: Generated<boolean>
    is_filler: Generated<boolean>
    excluded: Generated<boolean>
    is_hidden: Generated<boolean>
    locked: Generated<boolean>
    hidden_until: Date | null
  }
  grading_comments: {
    id: Generated<number>
    grading_form_id: number
    position: number
    body: string
  }
  grading_criteria: {
    id: Generated<number>
    grading_form_id: number
    position: number
    title: string
    student_text: string | null
    marker_text: string | null
    max_points: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  grading_forms: {
    id: Generated<number>
    activity_id: number
    method: string
    status: Generated<string>
    name: string
    description: string | null
    options: Json<unknown, string | null>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  grading_levels: {
    id: Generated<number>
    grading_criterion_id: number
    points: number
    body: string
  }
  grading_results: {
    id: Generated<number>
    submission_id: number
    grading_criterion_id: number
    grading_level_id: number | null
    points: number | null
    comment: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  group_members: {
    id: Generated<number>
    group_id: number
    user_id: number
    added_at: Date
  }
  grouping_groups: {
    id: Generated<number>
    grouping_id: number
    group_id: number
  }
  groupings: {
    id: Generated<number>
    course_id: number
    name: string
    id_number: string | null
    description: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  groups: {
    id: Generated<number>
    course_id: number
    name: string
    id_number: string | null
    description: string | null
    enrolment_key: string | null
    messaging: Generated<boolean>
    visibility: Generated<string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  lesson_answers: {
    id: Generated<number>
    lesson_attempt_id: number
    lesson_page_id: number
    response: Json<unknown, string | null>
    is_correct: boolean | null
    points: number | null
    max_points: number | null
    feedback: string | null
    marked_by: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  lesson_attempts: {
    id: Generated<number>
    activity_id: number
    user_id: number
    number: number
    lesson_page_id: number | null
    started_at: Date
    expires_at: Date | null
    finished_at: Date | null
    percent: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    is_preview: Generated<boolean>
  }
  lesson_pages: {
    id: Generated<number>
    activity_id: number
    type: string
    title: string
    body: string | null
    in_menu: Generated<boolean>
    allows_several: Generated<boolean>
    answers: Json<unknown, string>
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  lessons: {
    activity_id: number
    shows_progress: Generated<boolean>
    shows_score: Generated<boolean>
    shows_menu: Generated<boolean>
    menu_min_percent: Generated<number>
    default_feedback: Generated<boolean>
    time_limit_minutes: number | null
    password: string | null
    allows_review: Generated<boolean>
    offers_retry: Generated<boolean>
    max_tries: Generated<number>
    after_correct: Generated<string>
    pages_to_show: Generated<number>
    is_practice: Generated<boolean>
    custom_scoring: Generated<boolean>
    allows_retakes: Generated<boolean>
    retake_grading: Generated<string>
    min_questions: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    next_activity_id: number | null
  }
  links: {
    activity_id: number
    url: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    display: Generated<string>
  }
  lti_activities: {
    activity_id: number
    lti_tool_id: number
    url: string | null
    custom_params: string | null
    container: Generated<string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  lti_tools: {
    id: Generated<number>
    course_id: number | null
    name: string
    description: string | null
    url: string
    version: Generated<string>
    consumer_key: string | null
    secret: string | null
    client_id: string
    login_url: string | null
    redirect_urls: Json<unknown, string | null>
    custom_params: string | null
    container: Generated<string>
    shares_name: Generated<boolean>
    shares_email: Generated<boolean>
    accepts_grades: Generated<boolean>
    is_enabled: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    public_key: string | null
  }
  message_deletions: {
    id: Generated<number>
    message_id: number
    user_id: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  messages: {
    id: Generated<number>
    conversation_id: number
    sender_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  notifications: {
    id: string
    type: string
    notifiable_type: string
    notifiable_id: number
    data: string
    read_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  outcomes: {
    id: Generated<number>
    course_id: number
    scale_id: number | null
    name: string
    short_name: string
    description: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  pages: {
    activity_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    show_title: Generated<boolean>
    show_description: Generated<boolean>
    show_modified: Generated<boolean>
  }
  passkeys: {
    id: Generated<number>
    user_id: number
    credential_id: string
    public_key: string
    counter: Generated<number>
    transports: string | null
    name: string
    last_used_at: Date | null
    created_at: Generated<Date | null>
  }
  password_reset_tokens: {
    email: string
    token: string
    created_at: Generated<Date | null>
  }
  policies: {
    id: Generated<number>
    title: string
    type: Generated<string>
    summary: string | null
    body: string
    optional: Generated<boolean>
    status: Generated<string>
    version: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    audience: Generated<string>
  }
  policy_agreements: {
    id: Generated<number>
    policy_id: number
    version: number
    user_id: number
    agreed_at: Date
  }
  post_ratings: {
    id: Generated<number>
    post_id: number
    user_id: number
    rating: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  post_reads: {
    id: Generated<number>
    post_id: number
    user_id: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  posts: {
    id: Generated<number>
    discussion_id: number
    user_id: number
    parent_id: number | null
    body: string
    edited_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    subject: string | null
    word_count: number | null
    private_to_user_id: number | null
    edited_by: number | null
  }
  private_folder_files: {
    file_id: number
    folder_id: number
  }
  private_folders: {
    id: Generated<number>
    user_id: number
    parent_id: number | null
    name: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  profile_fields: {
    id: Generated<number>
    shortname: string
    name: string
    type: string
    options: Json<unknown, string | null>
    required: Generated<boolean>
    locked: Generated<boolean>
    visibility: Generated<string>
    position: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    default_value: string | null
    unique_values: Generated<boolean>
    on_signup: Generated<boolean>
  }
  profile_values: {
    id: Generated<number>
    profile_field_id: number
    user_id: number
    value: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  question_categories: {
    id: Generated<number>
    course_id: number
    parent_id: number | null
    name: string
    info: string | null
    id_number: string | null
    position: Generated<number>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  question_tags: {
    id: Generated<number>
    question_id: number
    tag: string
  }
  question_versions: {
    id: Generated<number>
    question_id: number
    number: number
    type: string
    name: string
    text: string
    default_mark: Generated<number>
    general_feedback: string | null
    content: Json<unknown, string | null>
    answer_key: Json<unknown, string | null>
    created_by: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  questions: {
    id: Generated<number>
    category_id: number
    type: string
    status: Generated<string>
    id_number: string | null
    created_by: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  quiz_answers: {
    id: Generated<number>
    quiz_attempt_id: number
    position: number
    question: Json<unknown, string>
    answer_key: Json<unknown, string | null>
    max_points: number
    response: Json<unknown, string | null>
    points: number | null
    feedback: string | null
    marked_by: number | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    question_id: number
    slot: number | null
    page: Generated<number>
    heading: string | null
    flagged: Generated<boolean>
    tries: Json<unknown, string | null>
    state: string | null
  }
  quiz_attempts: {
    id: Generated<number>
    activity_id: number
    user_id: number
    number: number
    status: string
    started_at: Date
    expires_at: Date | null
    submitted_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    current_page: Generated<number>
    behaviour: Generated<string>
  }
  quiz_feedback_bands: {
    id: Generated<number>
    activity_id: number
    min_percent: number
    text: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  quiz_overrides: {
    id: Generated<number>
    activity_id: number
    user_id: number | null
    group_id: number | null
    opens_at: Date | null
    due_at: Date | null
    closes_at: Date | null
    time_limit_minutes: number | null
    max_attempts: number | null
    password: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  quiz_questions: {
    id: Generated<number>
    activity_id: number
    type: string
    prompt: string
    options: Json<unknown, string | null>
    answer_key: Json<unknown, string | null>
    explanation: string | null
    points: Generated<number>
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  quiz_sections: {
    id: Generated<number>
    activity_id: number
    heading: string | null
    position: number
    shuffle: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  quiz_slots: {
    id: Generated<number>
    activity_id: number
    section_id: number
    question_id: number | null
    version: number | null
    mark: Generated<number>
    page: Generated<number>
    position: number
    random_category_id: number | null
    random_subcategories: Generated<boolean>
    random_tags: Json<unknown, string | null>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  quizzes: {
    activity_id: number
    time_limit_minutes: number | null
    max_attempts: Generated<number | null>
    grading_method: Generated<string>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    time_expiry_action: Generated<string>
    grace_seconds: number | null
    navigation: Generated<string>
    questions_per_page: Generated<number>
    behaviour: Generated<string>
    shuffle_within: Generated<boolean>
    builds_on_last: Generated<boolean>
    delay_first_seconds: number | null
    delay_later_seconds: number | null
    password: string | null
    decimals_grade: Generated<number>
    decimals_marks: number | null
    show_user_picture: Generated<string>
    review: Json<unknown, string | null>
  }
  recent_items: {
    id: Generated<number>
    user_id: number
    activity_id: number
    visited_at: Date
  }
  record_comments: {
    id: Generated<number>
    record_id: number
    user_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  record_fields: {
    id: Generated<number>
    activity_id: number
    type: string
    name: string
    description: string | null
    is_required: Generated<boolean>
    choices: Json<unknown, string | null>
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  record_sets: {
    activity_id: number
    needs_approval: Generated<boolean>
    edit_approved: Generated<boolean>
    allows_comments: Generated<boolean>
    entries_to_complete: Generated<number>
    entries_to_view: Generated<number>
    max_entries: Generated<number>
    read_only_from: Date | null
    read_only_until: Date | null
    sort_by: Generated<string>
    sort_descending: Generated<boolean>
    list_template: string | null
    single_template: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  record_values: {
    id: Generated<number>
    record_id: number
    record_field_id: number
    value: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  records: {
    id: Generated<number>
    activity_id: number
    user_id: number
    group_id: number | null
    is_approved: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  scales: {
    id: Generated<number>
    course_id: number | null
    name: string
    words: Json<string[], string>
    description: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  scheduled_runs: {
    id: Generated<number>
    task: string
    started_at: Date
    finished_at: Date | null
    ok: boolean | null
    output: string | null
  }
  sections: {
    id: Generated<number>
    course_id: number
    title: string
    summary: string | null
    position: number
    is_visible: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
    is_highlighted: Generated<boolean>
    parent_activity_id: number | null
    availability: Json<unknown, string | null>
  }
  sessions: {
    id: string
    user_id: number | null
    ip_address: string | null
    user_agent: string | null
    payload: string
    last_activity: number
  }
  settings: {
    key: string
    value: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  submission_comments: {
    id: Generated<number>
    submission_id: number
    user_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  submissions: {
    id: Generated<number>
    activity_id: number
    user_id: number
    number: Generated<number>
    status: string
    body: string | null
    submitted_at: Date | null
    extended_until: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    locked: Generated<boolean>
    workflow_state: Generated<string>
    marker_id: number | null
    group_id: number | null
    confirmed_by: Json<number[] | null, string | null>
    held_points: number | null
    held_feedback: string | null
    held_by: number | null
    modified_at: Date | null
  }
  user_preferences: {
    id: Generated<number>
    user_id: number
    name: string
    value: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  users: {
    id: Generated<number>
    name: string
    email: string
    email_verified_at: Date | null
    password: string
    remember_token: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    site_role: Generated<string>
    timezone: string | null
    email_notifications: Generated<boolean>
    suspended_at: Date | null
    erased_at: Date | null
    country: string | null
    city: string | null
    description: string | null
    interests: Json<string[] | null, string | null>
    web_page: string | null
    phone: string | null
    email_visibility: Generated<string>
    avatar_file_id: number | null
    avatar_description: string | null
    calendar_token: string | null
    first_login_at: Date | null
    last_login_at: Date | null
    last_access_at: Date | null
    must_change_password: Generated<boolean>
    two_factor_secret: string | null
    two_factor_recovery_codes: string | null
    two_factor_confirmed_at: Date | null
  }
  wiki_comments: {
    id: Generated<number>
    wiki_page_id: number
    user_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  wiki_pages: {
    id: Generated<number>
    activity_id: number
    group_id: number | null
    user_id: number | null
    space: string
    title: string
    title_key: string
    locked_by: number | null
    locked_at: Date | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    deleted_at: Date | null
  }
  wiki_versions: {
    id: Generated<number>
    wiki_page_id: number
    number: number
    user_id: number
    body: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  wikis: {
    activity_id: number
    mode: Generated<string>
    first_page: string
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshop_assessments: {
    id: Generated<number>
    workshop_submission_id: number
    user_id: number
    weight: Generated<number>
    percent: number | null
    feedback: string | null
    assessed_at: Date | null
    quality_percent: number | null
    quality_override: number | null
    overridden_by: number | null
    reviewer_feedback: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshop_criteria: {
    id: Generated<number>
    activity_id: number
    description: string
    max_points: Generated<number>
    weight: Generated<number>
    no_label: string | null
    yes_label: string | null
    position: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshop_levels: {
    id: Generated<number>
    workshop_criterion_id: number
    definition: string
    points: number
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshop_scores: {
    id: Generated<number>
    workshop_assessment_id: number
    workshop_criterion_id: number
    workshop_level_id: number | null
    points: number | null
    comment: string | null
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshop_submissions: {
    id: Generated<number>
    activity_id: number
    user_id: number
    example_number: Generated<number>
    title: string
    body: string | null
    submitted_at: Date
    percent: number | null
    override_percent: number | null
    overridden_by: number | null
    feedback: string | null
    is_published: Generated<boolean>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
  }
  workshops: {
    activity_id: number
    phase: Generated<string>
    strategy: Generated<string>
    assessment_item_id: number | null
    assessment_points: Generated<number>
    submission_instructions: string | null
    assessment_instructions: string | null
    conclusion: string | null
    text_mode: Generated<string>
    files_mode: Generated<string>
    max_files: Generated<number>
    late_submissions: Generated<boolean>
    self_assessment: Generated<boolean>
    feedback_mode: Generated<string>
    examples_mode: Generated<string>
    assess_from: Date | null
    assess_until: Date | null
    auto_switch: Generated<boolean>
    strictness: Generated<number>
    error_grades: Json<unknown, string | null>
    scheduled_allocation: Json<unknown, string | null>
    created_at: Generated<Date | null>
    updated_at: Generated<Date | null>
    submit_from: Date | null
  }
}
