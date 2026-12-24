<?php

namespace Addons\Reminders\Livewire;

use Addons\Reminders\Due;
use Addons\Reminders\Kind;
use Addons\Reminders\Models\Rule;
use Addons\Reminders\Models\Sent;
use Addons\Reminders\Reminders;
use App\Audit\Audit;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\Course;
use Closure;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule as Check;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithPagination;

/** The reminders of one course: set them up, see who would get one and what was sent. */
#[Title('Reminders')]
class CourseReminders extends Component
{
    use WithPagination;

    #[Locked]
    public Course $course;

    /** The reminder in the form; null while adding one. */
    #[Locked]
    public ?int $ruleId = null;

    /** The reminder that shows who would get it today. */
    #[Locked]
    public ?int $previewId = null;

    public string $kind = 'away';

    public string $activity = '';

    public string $days = '7';

    public string $maxTimes = '3';

    public string $subject = '';

    public string $body = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        $this->authorize('update', $this->course);
    }

    public function add(): void
    {
        $this->clearForm();
        $this->suggest();
        Flux::modal('reminder')->show();
    }

    public function edit(int $id): void
    {
        $rule = $this->rules()->findOrFail($id);

        $this->clearForm();
        $this->ruleId = $rule->id;
        $this->kind = $rule->kind->value;
        $this->activity = (string) $rule->activity_id;
        $this->days = (string) $rule->days;
        $this->maxTimes = (string) $rule->max_times;
        $this->subject = $rule->subject;
        $this->body = $rule->body;
        Flux::modal('reminder')->show();
    }

    /** Only a text that nobody touched goes along with the kind. */
    public function updatedKind(): void
    {
        foreach (Kind::cases() as $kind) {
            if ($this->subject === $kind->subject() && $this->body === $kind->body()) {
                $this->suggest();

                return;
            }
        }
    }

    public function save(): void
    {
        DB::transaction(function (): void {
            // One at a time, so two teachers together cannot pass the limit. The weaker lock, because a stronger one can end in a deadlock with whoever only names the course in the log.
            Course::whereKey($this->course->id)->lockForNoKeyUpdate()->first();
            $rule = $this->ruleId === null ? new Rule(['course_id' => $this->course->id]) : $this->rules()->lockForUpdate()->findOrFail($this->ruleId);
            $fixed = $rule->exists && $rule->sent()->exists();

            // What was sent counts for what the reminder is about, so that stays.
            if ($fixed) {
                $this->kind = $rule->kind->value;
                $this->activity = (string) $rule->activity_id;
            } elseif ($this->kind !== Kind::Unfinished->value) {
                $this->activity = '';
            }

            $valid = $this->validate([
                'kind' => ['required', Check::enum(Kind::class)],
                'activity' => $fixed ? ['string'] : [Check::requiredIf($this->kind === Kind::Unfinished->value), Check::in($this->activities()->modelKeys())],
                'days' => ['required', 'integer', 'between:1,90'],
                'maxTimes' => ['required', 'integer', 'between:1,5'],
                'subject' => ['required', 'string', 'max:150', $this->knowsItsWords(...)],
                'body' => ['required', 'string', 'max:5000', $this->knowsItsWords(...)],
            ], attributes: ['days' => __('number of days'), 'maxTimes' => __('number of times'), 'body' => __('text')]);

            if (! $rule->exists && $this->rules()->count() >= Rule::MOST) {
                throw ValidationException::withMessages(['kind' => __('This course already has :count reminders, and that is the most. Delete one first.', ['count' => Rule::MOST])]);
            }

            $new = ! $rule->exists;
            $rule->fill([
                'kind' => $valid['kind'],
                'activity_id' => $this->activity === '' ? null : (int) $this->activity,
                'days' => (int) $valid['days'],
                'max_times' => (int) $valid['maxTimes'],
                'subject' => $valid['subject'],
                'body' => $valid['body'],
            ])->save();
            $this->log($new ? 'reminders.added' : 'reminders.changed', $rule);
        });

        Flux::toast(variant: 'success', text: $this->ruleId === null ? __('Reminder saved. It is still switched off.') : __('Reminder saved.'));
        $this->clearForm();
        Flux::modal('reminder')->close();
    }

    public function turn(int $id, bool $on): void
    {
        $rule = $this->rules()->findOrFail($id);
        $rule->update(['is_on' => $on]);
        $this->log('reminders.changed', $rule);
        Flux::toast(variant: 'success', text: $on ? __('Reminder switched on.') : __('Reminder switched off.'));
    }

    public function delete(int $id): void
    {
        DB::transaction(function () use ($id): void {
            $rule = $this->rules()->lockForUpdate()->findOrFail($id);
            $rule->sent()->delete();
            $rule->delete();
            $this->log('reminders.deleted', $rule);
        });

        $this->resetPage();
        Flux::toast(variant: 'success', text: __('Reminder deleted.'));
    }

    public function preview(int $id): void
    {
        $this->previewId = $this->previewId === $id ? null : $this->rules()->findOrFail($id)->id;
    }

    public function render(): View
    {
        $rules = $this->rules()->with('activity.section.parentActivity.section')->withCount('sent')->orderBy('id')->get()->each->setRelation('course', $this->course);
        $previewed = $rules->find($this->previewId);

        return view('reminders::livewire.course-reminders', [
            'rules' => $rules,
            'closed' => Due::closed($this->course),
            'next' => Reminders::next(),
            'students' => $previewed ? Due::for($previewed) : null,
            'activities' => $this->activities(),
            'fixed' => $this->ruleId !== null && (bool) $rules->find($this->ruleId)?->sent_count,
            'sent' => Sent::whereIn('reminders_rule_id', $rules->modelKeys())->with('user')->orderByDesc('sent_at')->orderByDesc('id')->paginate(25)
                ->through(fn (Sent $one) => $one->setRelation('rule', $rules->find($one->reminders_rule_id))),
        ])->layoutData(['course' => $this->course]);
    }

    private function clearForm(): void
    {
        $this->reset('ruleId', 'kind', 'activity', 'days', 'maxTimes', 'subject', 'body');
        $this->resetErrorBag();
    }

    private function suggest(): void
    {
        $kind = Kind::tryFrom($this->kind) ?? Kind::Away;
        $this->subject = $kind->subject();
        $this->body = $kind->body();
    }

    /** Only a reminder about an activity can fill in {activity}. */
    private function knowsItsWords(string $field, string $value, Closure $fail): void
    {
        if ($this->kind !== Kind::Unfinished->value && str_contains($value, '{activity}')) {
            $fail(__('The word {activity} only works in a reminder about an activity.'));
        }
    }

    /** @return Collection<int, Activity> the activities a student can finish */
    private function activities(): Collection
    {
        return Activity::where('course_id', $this->course->id)->where('completion_rule', '!=', CompletionRule::None)
            ->whereHas('section')->orderBy('title')->orderBy('id')->get();
    }

    /** @return Builder<Rule> */
    private function rules(): Builder
    {
        return Rule::where('course_id', $this->course->id);
    }

    private function log(string $name, Rule $rule): void
    {
        Audit::log($name, $this->course, $this->course, ['rule' => $rule->id, ...$rule->only('subject', 'days', 'max_times', 'is_on')]);
    }
}
