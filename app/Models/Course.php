<?php

namespace App\Models;

use App\Enums\CourseRole;
use App\Settings\Settings;
use Database\Factories\CourseFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

#[Unguarded]
#[Hidden(['enrolment_key'])]
class Course extends Model
{
    /** @use HasFactory<CourseFactory> */
    use HasFactory, SoftDeletes;

    protected $attributes = [
        'is_published' => false,
        'self_enrolment' => false,
        'format' => 'sections',
        'show_dates' => true,
        'show_completion_conditions' => true,
        'completion_enabled' => true,
        'show_grades' => true,
    ];

    protected function casts(): array
    {
        return [
            'is_published' => 'boolean',
            'starts_at' => 'datetime',
            'ends_at' => 'datetime',
            'self_enrolment' => 'boolean',
            'enrolment_key' => 'encrypted',
            'hidden_by_category' => 'boolean',
            'group_mode_forced' => 'boolean',
            'format_options' => 'array',
            'show_dates' => 'boolean',
            'show_completion_conditions' => 'boolean',
            'completion_enabled' => 'boolean',
            'show_grades' => 'boolean',
            'completion_criteria' => 'array',
        ];
    }

    public function hasStarted(): bool
    {
        return ! $this->starts_at?->isFuture();
    }

    /** After the end the course is read only: no new work or posts. */
    public function hasEnded(): bool
    {
        return $this->ends_at !== null && ! $this->ends_at->isFuture();
    }

    /** @return BelongsTo<Category, $this> */
    public function category(): BelongsTo
    {
        return $this->belongsTo(Category::class);
    }

    /** @return HasMany<Enrolment, $this> */
    public function enrolments(): HasMany
    {
        return $this->hasMany(Enrolment::class);
    }

    /**
     * Everyone ever enrolled, including ended enrolments.
     *
     * @return BelongsToMany<User, $this>
     */
    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'enrolments')
            ->withPivot('id', 'role', 'ended_at', 'completed_at')
            ->withTimestamps();
    }

    /**
     * Students with an active enrolment.
     *
     * @return BelongsToMany<User, $this>
     */
    public function students(): BelongsToMany
    {
        return $this->users()->wherePivot('role', CourseRole::Student->value)
            ->where(fn (Builder $query) => Enrolment::whereCurrent($query));
    }

    /** @return HasMany<Group, $this> */
    public function groups(): HasMany
    {
        return $this->hasMany(Group::class);
    }

    /** @return HasMany<Grouping, $this> */
    public function groupings(): HasMany
    {
        return $this->hasMany(Grouping::class)->orderBy('name');
    }

    /** @return HasMany<EnrolmentMethod, $this> */
    public function enrolmentMethods(): HasMany
    {
        return $this->hasMany(EnrolmentMethod::class)->orderBy('position')->orderBy('id');
    }

    /**
     * Sections of the course page, General (position 0) first. The inside of a subsection is $activity->subsection.
     *
     * @return HasMany<Section, $this>
     */
    public function sections(): HasMany
    {
        return $this->hasMany(Section::class)->chaperone('course')
            ->whereNull('parent_activity_id')->orderBy('position')->orderBy('id');
    }

    /** One section on each page instead of all on one. */
    /** Both the site and the course have to have it on. */
    public function tracksCompletion(): bool
    {
        return $this->completion_enabled && Settings::get('completion_enabled');
    }

    public function showsOneSection(): bool
    {
        return ($this->format_options['layout'] ?? 'all') === 'one';
    }

    /** @return HasMany<Activity, $this> */
    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class);
    }

    /** @return HasMany<GradeItem, $this> */
    public function gradeItems(): HasMany
    {
        return $this->hasMany(GradeItem::class)->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<GradeCategory, $this> */
    public function gradeCategories(): HasMany
    {
        return $this->hasMany(GradeCategory::class)->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<GradeLetter, $this> */
    public function gradeLetters(): HasMany
    {
        return $this->hasMany(GradeLetter::class)->orderByDesc('lower_percent');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
