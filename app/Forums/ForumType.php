<?php

namespace App\Forums;

use App\Activities\ActivityType;
use App\Content\Outline;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\File;
use App\Models\Forum;
use App\Models\Post;
use App\Models\Section;
use App\Support\LocalTime;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ForumType extends ActivityType
{
    public const ATTACHMENT_SIZES = [10, 50, 100, 500, 1024, 2048, 5120, 10240];

    public const LOCK_DAYS = [1, 7, 14, 30, 60, 90, 365];

    public const AGGREGATES = ['average', 'count', 'maximum', 'minimum', 'sum'];

    /** Stored as they are. The two rating dates are converted, so they are not here. */
    private const COLUMNS = [
        'students_can_start', 'type', 'max_attachment_kb', 'max_attachments', 'show_word_count', 'subscription_mode',
        'read_tracking', 'block_period_days', 'block_threshold', 'warn_threshold', 'lock_after_days', 'rating_roles',
        'rating_aggregate', 'rating_max', 'grade_max', 'completion_discussions', 'completion_replies', 'completion_posts',
    ];

    public function key(): string
    {
        return 'forum';
    }

    public function label(): string
    {
        return __('Forum');
    }

    public function description(): string
    {
        return __('A place to ask, answer and discuss, or a board for announcements.');
    }

    public function icon(): string
    {
        return 'chat-bubble-left-right';
    }

    public function category(): string
    {
        return 'communication';
    }

    public function defaults(): array
    {
        return [
            'students_can_start' => true,
            'type' => ForumKind::General->value,
            'max_attachment_kb' => 10240,
            'max_attachments' => 9,
            'show_word_count' => false,
            'subscription_mode' => 'optional',
            'read_tracking' => 'optional',
            'block_period_days' => 0,
            'block_threshold' => 0,
            'warn_threshold' => 0,
            'lock_after_days' => null,
            'rating_roles' => 'none',
            'rating_aggregate' => 'average',
            'rating_max' => 100,
            'rating_from' => null,
            'rating_to' => null,
            'grade_type' => 'none',
            'grade_max' => null,
            'scale_id' => '',
            'pass_points' => '',
            'completion_discussions' => 0,
            'completion_replies' => 0,
            'completion_posts' => 0,
        ];
    }

    public function rules(): array
    {
        $count = ['required', 'integer', 'min:0', 'max:1000'];

        return [
            'settings.students_can_start' => ['required', 'boolean'],
            'settings.type' => ['required', Rule::enum(ForumKind::class)],
            'settings.max_attachment_kb' => ['required', Rule::in(self::ATTACHMENT_SIZES)],
            'settings.max_attachments' => ['required', 'integer', 'min:0', 'max:100'],
            'settings.show_word_count' => ['required', 'boolean'],
            'settings.subscription_mode' => ['required', Rule::in(['optional', 'forced', 'auto', 'disabled'])],
            'settings.read_tracking' => ['required', Rule::in(['optional', 'off'])],
            'settings.block_period_days' => ['required', 'integer', 'min:0', 'max:7'],
            'settings.block_threshold' => $count,
            'settings.warn_threshold' => $count,
            'settings.lock_after_days' => ['nullable', Rule::in(self::LOCK_DAYS)],
            'settings.rating_roles' => ['required', Rule::in(['none', 'staff', 'all'])],
            'settings.rating_aggregate' => ['required', Rule::in(self::AGGREGATES)],
            'settings.rating_max' => ['required', 'integer', 'min:1', 'max:100'],
            'settings.rating_from' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'settings.rating_to' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'settings.grade_type' => ['required', Rule::in(['none', 'value', 'scale'])],
            'settings.grade_max' => ['nullable', 'required_if:settings.grade_type,value', 'integer', 'min:1', 'max:1000'],
            'settings.scale_id' => ['nullable', 'required_if:settings.grade_type,scale', 'integer'],
            'settings.pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0'],
            'settings.completion_discussions' => $count,
            'settings.completion_replies' => $count,
            'settings.completion_posts' => $count,
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.forums.settings';
    }

    public function load(Activity $a): array
    {
        $forum = $a->forum;

        return [
            ...$forum->only(self::COLUMNS),
            'type' => $forum->type->value,
            'rating_from' => LocalTime::forInput($forum->rating_from),
            'rating_to' => LocalTime::forInput($forum->rating_to),
            'grade_type' => $forum->gradeType(),
            'scale_id' => $a->gradeItem->scale_id ?? '',
            'pass_points' => isset($a->gradeItem->pass_points) ? (string) (float) $a->gradeItem->pass_points : '',
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $settings['grade_type'] ??= filled($settings['grade_max'] ?? null) ? 'value' : 'none';
        $settings += $this->defaults();
        $values = [
            ...Arr::only($settings, self::COLUMNS),
            // An empty select or number field arrives as "".
            'lock_after_days' => $settings['lock_after_days'] ?: null,
            'grade_max' => $settings['grade_type'] === 'value' ? ($settings['grade_max'] ?: null) : null,
            'rating_from' => LocalTime::toUtc($settings['rating_from']),
            'rating_to' => LocalTime::toUtc($settings['rating_to']),
        ];

        $this->check($a, $values, $settings['grade_type']);

        $forum = Forum::updateOrCreate(['activity_id' => $a->id], $values);
        $a->setRelation('forum', $forum);

        if ($forum->type === ForumKind::Single && Auth::user()) {
            Discussions::keepSingle($a, Auth::user());
        }

        $rated = $forum->rating_roles !== 'none';
        $item = match (true) {
            $rated => ['type' => 'value', 'max_points' => $forum->rating_max],
            $settings['grade_type'] === 'value' => ['type' => 'value', 'max_points' => $forum->grade_max, 'pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null],
            $settings['grade_type'] === 'scale' => ['type' => 'scale', 'scale_id' => $settings['scale_id'], 'pass_points' => null],
            $a->gradeItem?->type === 'scale' => ['type' => 'value'], // no longer graded with the scale
            default => null,
        };

        if ($item === null) {
            return;
        }

        try {
            $a->setRelation('gradeItem', GradeBook::updateItem(GradeBook::itemFor($a), $item));
        } catch (ValidationException $e) {
            $fields = $rated ? ['type' => 'rating_roles', 'max_points' => 'rating_max'] : ['type' => 'grade_type', 'max_points' => 'grade_max'];

            throw ValidationException::withMessages(Arr::mapWithKeys($e->errors(), fn (array $messages, string $field) => ['settings.'.($fields[$field] ?? $field) => $messages]));
        }
    }

    public function component(): string
    {
        return 'forums.board';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function staffLinks(Activity $a): array
    {
        return [
            ...(in_array($a->forum?->gradeType(), ['value', 'scale'], true) ? [['label' => __('Grade people'), 'url' => route('forums.grade', $a)]] : []),
            ...($a->forum?->subscriptionMode() !== 'disabled' ? [['label' => __('Subscribers'), 'url' => route('forums.subscribers', $a)]] : []),
        ];
    }

    /** Settings only. A single discussion is copied with its opening post, because it belongs to the forum itself. */
    public function duplicate(Activity $from, Activity $to): void
    {
        $from->files()->where('collection', 'content')->get()->each(fn (File $file) => FileStore::copy($file, $to));
        $this->save($to, $this->load($from));
    }

    /** Discussions stay on record but nobody sees them any more. Marks and completion belong to other parts. */
    public function reset(Activity $a): void
    {
        DB::transaction(fn () => $a->discussions()->get()->each(fn (Discussion $discussion) => $discussion->delete()));

        if ($a->forum->type === ForumKind::Single && Auth::user()) {
            Discussions::keepSingle($a, Auth::user());
        }
    }

    public function submitters(Activity $a): array
    {
        return Post::query()
            ->whereHas('discussion', fn ($discussion) => $discussion->where('activity_id', $a->id))
            ->groupBy('user_id')
            ->selectRaw('user_id, count(*) as posts, count(parent_id) as replies')
            ->toBase()->get()
            ->filter(fn (object $row) => Discussions::satisfies($a->forum, $row->posts - $row->replies, $row->replies))
            ->pluck('user_id')->all();
    }

    public static function sizeLabel(int $kb): string
    {
        return $kb >= 1024 ? ($kb / 1024).' MB' : $kb.' KB';
    }

    /** The board every new course starts with. Call it inside the transaction that creates the course. */
    public static function addAnnouncements(Course $course, Section $section): Activity
    {
        $activity = new Activity;
        $activity->forceFill([
            'course_id' => $course->id,
            'section_id' => $section->id,
            'type' => 'forum',
            'title' => __('Announcements'),
            'position' => Outline::nextActivityPosition($section->id),
        ])->save();

        (new self)->save($activity, ['students_can_start' => false, 'subscription_mode' => 'forced']);

        return $activity;
    }

    /** @param  array<string, mixed>  $values */
    private function check(Activity $a, array $values, string $gradeType): void
    {
        $errors = array_filter([
            'settings.warn_threshold' => $values['block_threshold'] > 0 && $values['warn_threshold'] >= $values['block_threshold']
                ? __('The warning must come before the limit.') : null,
            'settings.rating_to' => $values['rating_from'] && $values['rating_to'] && $values['rating_to']->lte($values['rating_from'])
                ? __('Rating must end after it starts.') : null,
            'settings.grade_type' => $gradeType !== 'none' && $values['rating_roles'] !== 'none'
                ? __('A forum has one mark. Use ratings or whole forum grading, not both.') : null,
            'settings.type' => $values['type'] === ForumKind::Single->value && $a->discussions()->count() > 1
                ? __('This forum already has several discussions, so it cannot become a single discussion.') : null,
        ]);

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }
    }
}
