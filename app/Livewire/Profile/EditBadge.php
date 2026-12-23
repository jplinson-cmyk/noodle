<?php

namespace App\Livewire\Profile;

use App\Badges\Badges;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\Badge;
use App\Models\Course;
use App\Models\File;
use App\Personal\Tags;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;
use Livewire\WithPagination;

/** Makes a badge, and later changes it, switches it on and off, and gives it by hand. */
class EditBadge extends Component
{
    use WithFileUploads, WithPagination;

    #[Locked]
    public ?int $badgeId = null;

    #[Locked]
    public ?int $courseId = null;

    public string $name = '';

    public string $description = '';

    /** Separated by commas. */
    public ?string $tags = '';

    public $image = null;

    public bool $manual = true;

    public bool $finish_course = false;

    /** @var list<string> */
    public array $activities = [];

    /** all or any */
    public string $needs = 'all';

    public string $message_subject = '';

    public string $message_body = '';

    /** Finds people to give the badge to. */
    public string $search = '';

    public function mount(?string $course = null, ?string $badge = null): void
    {
        if ($badge === null) {
            $in = $course === null ? null : Course::findOrFail((int) $course);
            Gate::authorize('create', [Badge::class, $in]);
            $this->courseId = $in?->id;

            return;
        }

        $this->badgeId = (int) $badge;
        $found = $this->badge();
        $this->courseId = $found->course_id;
        $this->fill([
            'name' => $found->name,
            'description' => (string) $found->description,
            'tags' => implode(', ', $found->tags ?? []),
            'manual' => (bool) ($found->criteria['manual'] ?? false),
            'finish_course' => (bool) ($found->criteria['course'] ?? false),
            'activities' => array_map(strval(...), $found->criteria['activities'] ?? []),
            'needs' => ($found->criteria['all'] ?? true) ? 'all' : 'any',
            'message_subject' => (string) $found->message_subject,
            'message_body' => (string) $found->message_body,
        ]);
    }

    public function save(): void
    {
        $badge = $this->badgeId ? $this->badge() : new Badge(['course_id' => $this->courseId, 'created_by' => Auth::id()]);
        $badge->exists || Gate::authorize('create', [Badge::class, $badge->course]);

        $valid = $this->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['required', 'string', 'max:2000'],
            'image' => [$badge->image ? 'nullable' : 'required', 'image', 'mimes:jpg,jpeg,png,webp', 'max:2048'],
            'tags' => ['nullable', 'string', 'max:500'],
            'manual' => ['boolean'],
            'finish_course' => ['boolean'],
            'activities' => ['array'],
            'activities.*' => ['integer', Rule::exists('activities', 'id')->where('course_id', $this->courseId ?? 0)->whereNull('deleted_at')],
            'needs' => [Rule::in(['all', 'any'])],
            'message_subject' => ['nullable', 'string', 'max:200'],
            'message_body' => ['nullable', 'string', 'max:5000'],
        ], attributes: ['activities.*' => __('activity')]);

        $badge->fill([
            'name' => $valid['name'],
            'description' => $valid['description'],
            'tags' => Tags::parse($valid['tags']) ?: null,
            'message_subject' => $valid['message_subject'] ?: null,
            'message_body' => $valid['message_body'] ?: null,
        ]);

        // People who already have it must all have earned it the same way.
        if (! $this->locked($badge)) {
            $badge->criteria = [
                'manual' => $valid['manual'],
                'course' => $this->courseId !== null && $valid['finish_course'],
                'activities' => array_map(intval(...), $valid['activities']),
                'all' => $valid['needs'] === 'all',
            ];
        }

        DB::transaction(function () use ($badge) {
            $badge->save();

            if ($this->image) {
                $old = $badge->image;
                FileStore::store($badge, $this->image, 'badge', Auth::user());
                $old && FileStore::delete($old);
            }
        });

        Flux::toast(variant: 'success', text: __('Saved.'));

        if ($this->badgeId === null) {
            $this->redirectRoute('badges.edit', $badge->id, navigate: true);
        }

        $this->reset('image');
    }

    public function switchOn(): void
    {
        $badge = $this->badge();
        $criteria = $badge->criteria ?? [];

        if (! ($criteria['manual'] ?? false) && ! ($criteria['course'] ?? false) && ! ($criteria['activities'] ?? [])) {
            throw ValidationException::withMessages(['manual' => __('Choose at least one way to earn this badge and save it first.')]);
        }

        $badge->update(['status' => 'active']);
        Badges::review($badge);
        Flux::toast(variant: 'success', text: __('People can now earn this badge.'));
    }

    public function switchOff(): void
    {
        $this->badge()->update(['status' => 'inactive']);
        Flux::toast(text: __('Nobody can earn this badge now. People who have it keep it.'));
    }

    public function give(int $userId): void
    {
        $badge = $this->badge();
        abort_unless($badge->status === 'active' && ($badge->criteria['manual'] ?? false), 422);

        Badges::give($badge, Badges::candidates($badge)->findOrFail($userId), Auth::user());
        Flux::toast(variant: 'success', text: __('Badge given.'));
    }

    public function takeBack(int $awardId): void
    {
        Badges::takeBack($this->badge()->awards()->findOrFail($awardId));
        Flux::toast(text: __('Badge taken back.'));
    }

    public function delete(): void
    {
        $badge = $this->badge();
        abort_if($badge->awards()->exists(), 422);

        DB::transaction(function () use ($badge) {
            File::where('attachable_type', $badge->getMorphClass())->where('attachable_id', $badge->id)->get()->each(fn (File $file) => FileStore::delete($file));
            $badge->delete();
        });

        $this->redirect($badge->course_id ? route('badges.course', $badge->course_id) : route('badges.site'), navigate: true);
    }

    public function render(): View
    {
        $badge = $this->badgeId ? $this->badge() : null;
        $course = $this->courseId ? Course::findOrFail($this->courseId) : null;
        $badge ?? Gate::authorize('create', [Badge::class, $course]);
        $canGive = $badge?->status === 'active' && ($badge->criteria['manual'] ?? false);
        $search = trim($this->search);

        return view('livewire.profile.edit-badge', [
            'badge' => $badge,
            'course' => $course,
            'locked' => $badge && $this->locked($badge),
            'choices' => $course ? Activity::where('course_id', $course->id)->whereNot('completion_rule', 'none')->orderBy('title')->pluck('title', 'id') : collect(),
            'awards' => $badge?->awards()->with('user')->latest('awarded_at')->latest('id')->paginate(25),
            'canGive' => $canGive,
            'people' => $canGive && mb_strlen($search) >= 2
                ? Badges::candidates($badge)->whereLike('name', '%'.addcslashes($search, '%_\\').'%')->orderBy('name')->limit(10)->get(['id', 'name'])
                : collect(),
        ])->title($badge?->name ?? __('Add a new badge'))->layoutData($course ? ['course' => $course] : []);
    }

    private function badge(): Badge
    {
        $badge = Badge::with(['course', 'image'])->findOrFail($this->badgeId);
        Gate::authorize('manage', $badge);

        return $badge;
    }

    private function locked(Badge $badge): bool
    {
        return $badge->exists && ($badge->status === 'active' || $badge->awards()->exists());
    }
}
