<?php

namespace App\Models;

use App\Settings\Settings;
use Carbon\CarbonInterface;
use Database\Factories\SectionFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\Auth;

/** Position 0 is the General section: always first, always shown, never moved or deleted. */
#[Unguarded]
class Section extends Model
{
    /** @use HasFactory<SectionFactory> */
    use HasFactory, SoftDeletes;

    protected $attributes = ['is_visible' => true, 'is_highlighted' => false, 'availability' => null];

    protected function casts(): array
    {
        return ['is_visible' => 'boolean', 'is_highlighted' => 'boolean', 'availability' => 'array'];
    }

    /**
     * An empty title means "use the default name", which follows the position and the course format.
     *
     * @return Attribute<string, string>
     */
    protected function title(): Attribute
    {
        return Attribute::get(fn (?string $value) => filled($value) ? $value : $this->defaultTitle());
    }

    public function hasOwnTitle(): bool
    {
        return filled($this->getRawOriginal('title'));
    }

    public function defaultTitle(): string
    {
        if ($this->isGeneral()) {
            return __('General');
        }

        // The inside of a subsection goes by the name of the subsection.
        if ($this->parent_activity_id !== null) {
            return $this->parentActivity->title ?? __('Section');
        }

        if ($week = $this->week()) {
            return $week[0]->format('j M').' - '.$week[1]->subDay()->format('j M');
        }

        return $this->position === null ? __('Section') : __('Section :number', ['number' => $this->position]);
    }

    public function isGeneral(): bool
    {
        return $this->position === 0 && $this->parent_activity_id === null;
    }

    /**
     * To sort by: a subsection comes right after the section it is in.
     *
     * @return array{int, int}
     */
    public function place(): array
    {
        return $this->parent_activity_id === null
            ? [(int) $this->position, -1]
            : [(int) $this->parentActivity?->section?->position, (int) $this->parentActivity?->position];
    }

    /**
     * The seven days a section of a weekly course stands for, in the reader's timezone. The end is not included.
     *
     * @return array{CarbonInterface, CarbonInterface}|null
     */
    public function week(): ?array
    {
        if (! $this->position || $this->parent_activity_id !== null || $this->course?->format !== 'weekly' || ! $this->course->starts_at) {
            return null;
        }

        $start = $this->course->starts_at->setTimezone(Auth::user()->timezone ?? Settings::get('timezone'))->startOfDay()->addWeeks($this->position - 1);

        return [$start, $start->addWeek()];
    }

    /** Marked by the teacher or, in a weekly course, this week. */
    public function isCurrent(): bool
    {
        $week = $this->week();

        return $week ? now()->gte($week[0]) && now()->lt($week[1]) : $this->is_highlighted;
    }

    /** Hidden sections hide everything inside them, whatever its own setting. */
    public function isShown(): bool
    {
        return $this->is_visible
            && ($this->parent_activity_id === null || ($this->parentActivity?->is_visible && $this->parentActivity->section?->is_visible));
    }

    /**
     * Matches isShown().
     *
     * @param  Builder<self>  $query
     */
    public function scopeShown(Builder $query): void
    {
        $query->where('is_visible', true)
            ->where(fn (Builder $place) => $place->whereNull('parent_activity_id')
                ->orWhereHas('parentActivity', fn (Builder $parent) => $parent->where('is_visible', true)
                    ->whereHas('section', fn (Builder $outer) => $outer->where('is_visible', true))));
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return HasMany<Activity, $this> */
    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class)->orderBy('position')->orderBy('id');
    }

    /**
     * The subsection this is the inside of.
     *
     * @return BelongsTo<Activity, $this>
     */
    public function parentActivity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'parent_activity_id');
    }
}
