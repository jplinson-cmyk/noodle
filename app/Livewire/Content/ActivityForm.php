<?php

namespace App\Livewire\Content;

use App\Activities\ActivityType;
use App\Activities\ActivityTypes;
use App\Audit\Audit;
use App\Availability\EditsAvailability;
use App\Completion\Completion;
use App\Content\Outline;
use App\Content\SubsectionType;
use App\Files\AllowedFile;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use App\Support\LocalTime;
use App\Support\Markdown;
use Carbon\CarbonInterface;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** The fields every activity shares, plus the settings of its type. */
abstract class ActivityForm extends Component
{
    use EditsAvailability, WithFileUploads;

    #[Locked]
    public Course $course;

    #[Locked]
    public ?Activity $activity = null;

    #[Locked]
    public string $type = '';

    public string|int|null $section_id = null;

    public string $title = '';

    public ?string $intro = '';

    public bool $show_description = false;

    public bool $is_visible = true;

    public string $group_mode = 'none';

    public string|int|null $grouping_id = '';

    public ?string $opens_at = null;

    public ?string $due_at = null;

    public ?string $closes_at = null;

    public string $completion_rule = 'none';

    /** Puts the activity on the timeline of students who have not finished it. */
    public ?string $expected_completion_at = null;

    /** @var array<string, mixed> */
    public array $settings = [];

    abstract protected function authorizeSave(): void;

    public function hydrate(): void
    {
        // Livewire reloads a deleted record as if it were still there.
        abort_if($this->course->trashed() || $this->activity?->trashed(), 404);

        $this->authorizeSave();
    }

    /** @return array<string, mixed> */
    protected function rules(): array
    {
        return [
            'title' => [$this->namesItself() ? 'nullable' : 'required', 'string', 'max:200'],
            'section_id' => ['required', 'integer', Rule::in(array_keys($this->places()))],
            'intro' => ['nullable', 'string', 'max:50000'],
            'show_description' => ['boolean'],
            'is_visible' => ['boolean'],
            'group_mode' => ['required', Rule::in(['none', 'separate', 'visible'])],
            'grouping_id' => ['nullable', 'integer', Rule::exists('groupings', 'id')->where('course_id', $this->course->id)],
            'opens_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'due_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'closes_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'completion_rule' => ['required', Rule::in($this->activityType()->completionChoices())],
            'expected_completion_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            ...collect($this->activityType()->rules())->mapWithKeys(
                // A type does not know the course, whose upload limit can be lower than the site's.
                fn ($rules, string $key) => [Str::start($key, 'settings.') => is_array($rules)
                    ? array_map(fn ($rule) => $rule instanceof AllowedFile ? new AllowedFile($this->course) : $rule, $rules) : $rules]
            ),
        ];
    }

    /** @return array<string, string> */
    protected function validationAttributes(): array
    {
        return collect($this->rules())->keys()
            ->mapWithKeys(fn (string $key) => [$key => Str::of($key)->after('settings.')->before('.*')->replace('_', ' ')->value()])
            ->merge([
                'section_id' => __('section'),
                'title' => __('name'),
                'grouping_id' => __('grouping'),
                'intro' => __('description'),
                'expected_completion_at' => __('reminder'),
                'opens_at' => __('opening date'),
                'due_at' => __('due date'),
                'closes_at' => __('closing date'),
            ])->all();
    }

    /** @return array<string, string> */
    protected function messages(): array
    {
        return [
            'settings.body.required_without' => __('Write some content or add an image.'),
            'settings.image_alt.required_with' => __('Describe the image for people who cannot see it.'),
        ];
    }

    /** $return goes back to the course page instead of opening the activity. */
    public function save(bool $return = false): void
    {
        $this->authorizeSave();

        $valid = $this->validate();
        $dates = $this->dates();
        $restrictions = $this->validAvailability();
        $created = $this->activity === null;

        // Kept, so a second click updates this activity instead of adding another.
        $this->activity = DB::transaction(function () use ($valid, $dates, $restrictions, $created) {
            $activity = $this->activity ?? new Activity;

            if ($created) {
                $activity->forceFill(['course_id' => $this->course->id, 'type' => $this->type]);
            }

            if ($activity->section_id !== (int) $valid['section_id']) {
                $activity->forceFill([
                    'section_id' => (int) $valid['section_id'],
                    'position' => Outline::nextActivityPosition((int) $valid['section_id']),
                ]);
            }

            $activity->forceFill([
                'title' => trim((string) $valid['title']) ?: $this->nameFrom($valid['intro']),
                'intro' => $valid['intro'] ?: null,
                'show_description' => $valid['show_description'],
                'is_visible' => $valid['is_visible'],
                'group_mode' => $valid['group_mode'],
                'grouping_id' => $valid['grouping_id'] ?: null,
                'completion_rule' => $valid['completion_rule'],
                'expected_completion_at' => LocalTime::toUtc($valid['expected_completion_at']),
                'availability' => $restrictions,
                ...$dates,
            ])->save();

            $ruleChanged = ! $created && $activity->wasChanged('completion_rule');

            // Only validated settings reach the type, never extra keys sent by the browser.
            $this->activityType()->save($activity, ($valid['settings'] ?? []) + $this->activityType()->defaults());

            // After the type has saved, because a new pass mark also decides who is done.
            if ($ruleChanged) {
                Completion::recheck($activity);
            }

            Audit::log($created ? 'activity.created' : 'activity.updated', $activity, $this->course, ['title' => $activity->title]);

            return $activity;
        });

        $return || $this->activityType()->showsInline()
            ? $this->redirect(route('courses.show', $this->course).'#activity-'.$this->activity->id, navigate: true)
            : $this->redirectRoute('activities.show', $this->activity, navigate: true);
    }

    public function render(): View
    {
        $type = $this->activityType();

        return view('livewire.content.activity-form', [
            'activityType' => $type,
            'sections' => $this->places(),
            'groupings' => $this->course->groupings,
            'finished' => $this->activity?->completions()->count() ?? 0,
        ])->title($this->activity
            ? __('Edit :title', ['title' => $this->activity->title])
            : __('Add :type', ['type' => $type->label()]))
            ->layoutData(['course' => $this->course, 'activity' => $this->activity, 'canEdit' => true]);
    }

    /**
     * Where the activity can go: sections, and the subsections in them. A subsection cannot go inside another.
     *
     * @return array<int, string> names by section id
     */
    private function places(): array
    {
        $inside = $this->type === SubsectionType::KEY ? collect() : Section::where('course_id', $this->course->id)
            ->whereHas('parentActivity')->with('parentActivity')->get()->groupBy('parentActivity.section_id');

        return $this->course->sections()->get()->reduce(fn (array $places, Section $section) => $places + [$section->id => $section->title]
            + $inside->get($section->id, collect())->mapWithKeys(fn (Section $inner) => [$inner->id => $section->title.' / '.$inner->parentActivity->title])->all(), []);
    }

    protected function activityType(): ActivityType
    {
        return ActivityTypes::get($this->type);
    }

    /** Text printed on the course page needs no name of its own. */
    protected function namesItself(): bool
    {
        return $this->activityType()->showsInline() && $this->type !== SubsectionType::KEY;
    }

    /** The first words of the text, for the course index. */
    protected function nameFrom(?string $text): string
    {
        return Str::limit(Str::squish(html_entity_decode(strip_tags((string) Markdown::render($text)), ENT_QUOTES)), 50) ?: $this->activityType()->label();
    }

    /** @return array<string, CarbonInterface|null> */
    private function dates(): array
    {
        $dates = collect(['opens_at', 'due_at', 'closes_at'])
            ->mapWithKeys(fn (string $field) => [$field => LocalTime::toUtc($this->{$field} ?: null)])
            ->all();

        ['opens_at' => $opens, 'due_at' => $due, 'closes_at' => $closes] = $dates;

        $errors = array_filter([
            'due_at' => $opens && $due && $due->lte($opens) ? __('The due date must be after the opening date.') : null,
            'closes_at' => match (true) {
                $closes && $due && $closes->lt($due) => __('The closing date cannot be before the due date.'),
                $closes && $opens && $closes->lte($opens) => __('The closing date must be after the opening date.'),
                default => null,
            },
        ]);

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        return $dates;
    }
}
