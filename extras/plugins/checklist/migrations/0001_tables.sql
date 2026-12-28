create table checklist_lists (
    activity_id bigint primary key references activities (id),
    -- student, teacher or both. With both, the tick of the teacher is the one that counts.
    who_ticks varchar(10) not null default 'student',
    created_at timestamp(0),
    updated_at timestamp(0)
);

create table checklist_items (
    id bigserial primary key,
    activity_id bigint not null references activities (id),
    text varchar(500) not null,
    -- must, may or heading
    kind varchar(10) not null default 'must',
    due_at timestamp(0),
    -- The activity that ticks this item.
    linked_activity_id bigint references activities (id),
    position integer not null default 0
);
create index on checklist_items (activity_id);
create index on checklist_items (linked_activity_id);

-- One item for one person: when the student ticked it, and when a teacher did.
create table checklist_ticks (
    id bigserial primary key,
    checklist_item_id bigint not null references checklist_items (id),
    user_id bigint not null references users (id),
    by_student timestamp(0),
    by_teacher timestamp(0),
    teacher_id bigint references users (id),
    unique (checklist_item_id, user_id)
);
create index on checklist_ticks (user_id);
