<?php

namespace App\Models;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Groups\Groups;
use App\Notifications\Profile\ResetPassword;
use App\People\RoleSwitch;
use App\Settings\Settings;
use Database\Factories\UserFactory;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Laravel\Fortify\TwoFactorAuthenticatable;

/**
 * @property int $id
 * @property string $name
 * @property string $email
 * @property Carbon|null $email_verified_at
 * @property string $password
 * @property string|null $two_factor_secret
 * @property string|null $two_factor_recovery_codes
 * @property Carbon|null $two_factor_confirmed_at
 * @property string|null $remember_token
 * @property SiteRole $site_role
 * @property string|null $timezone
 * @property bool $email_notifications
 * @property Carbon|null $suspended_at
 * @property Carbon|null $erased_at
 * @property string|null $country
 * @property string|null $city
 * @property string|null $description
 * @property list<string>|null $interests
 * @property string|null $web_page
 * @property string|null $phone
 * @property string $email_visibility hidden, course or everyone
 * @property int|null $avatar_file_id
 * @property string|null $avatar_description
 * @property string|null $calendar_token
 * @property Carbon|null $first_login_at
 * @property Carbon|null $last_login_at
 * @property Carbon|null $last_access_at
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 */
#[Fillable(['name', 'email', 'password', 'timezone', 'email_notifications'])]
#[Hidden(['password', 'two_factor_secret', 'two_factor_recovery_codes', 'remember_token', 'calendar_token'])]
class User extends Authenticatable implements MustVerifyEmail
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable, TwoFactorAuthenticatable;

    protected $attributes = [
        'site_role' => 'member',
        'email_notifications' => true,
        'email_visibility' => 'course',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'site_role' => SiteRole::class,
            'email_notifications' => 'boolean',
            'suspended_at' => 'datetime',
            'erased_at' => 'datetime',
            'interests' => 'array',
            'first_login_at' => 'datetime',
            'last_login_at' => 'datetime',
            'last_access_at' => 'datetime',
            'must_change_password' => 'boolean',
            'two_factor_confirmed_at' => 'datetime',
        ];
    }

    /**
     * Get the user's initials
     */
    public function initials(): string
    {
        $initials = Str::initials($this->name, true);

        return Str::length($initials) > 1
            ? Str::substr($initials, 0, 1).Str::substr($initials, -1)
            : $initials;
    }

    /**
     * Emails are unique whatever their case, and PostgreSQL compares case.
     *
     * @return Attribute<string, string>
     */
    protected function email(): Attribute
    {
        return Attribute::set(fn (string $value) => Str::lower(trim($value)));
    }

    /**
     * Null means the site's own time zone. A forced one hides what the person chose, and keeps it for later.
     *
     * @return Attribute<string|null, string|null>
     */
    protected function timezone(): Attribute
    {
        return Attribute::get(fn (?string $value) => $value === null || Settings::get('force_timezone') ? null : $value);
    }

    /**
     * Uses the site, but has not confirmed the address on the account, so it may belong to somebody else. Nobody gives
     * such an account a role. People who were invited have never signed in, so they are not meant here.
     */
    public function claimsAddress(): bool
    {
        return $this->email_verified_at === null && $this->first_login_at !== null;
    }

    /**
     * For a visitor the email goes out after the answer. Otherwise the wait, or an error of the mail server, shows that
     * the address has an account.
     *
     * @param  string  $token
     */
    public function sendPasswordResetNotification(#[\SensitiveParameter] $token): void
    {
        $send = fn () => $this->notify(new ResetPassword($token));

        Auth::guest() ? defer($send) : $send();
    }

    /**
     * Without the people of claimsAddress().
     *
     * @param  Builder<self>  $query
     */
    public function scopeSureOfAddress(Builder $query): void
    {
        $query->where(fn (Builder $either) => $either->whereNotNull('email_verified_at')->orWhereNull('first_login_at'));
    }

    public function isAdmin(): bool
    {
        return $this->site_role === SiteRole::Admin;
    }

    public function managesSite(): bool
    {
        return in_array($this->site_role, [SiteRole::Admin, SiteRole::Manager], true);
    }

    /** The role this person acts in here: the one they are trying out, else the one of their enrolment. None in a deleted course. */
    public function roleIn(Course $course): ?CourseRole
    {
        if ($course->trashed()) {
            return null;
        }

        $switched = RoleSwitch::current($this, $course);

        return $switched === null ? $this->enrolledRole($course) : CourseRole::tryFrom($switched);
    }

    /** Reads the loaded enrolments, so many checks cost one query. Reload the relation after changing it. */
    public function enrolledRole(Course $course): ?CourseRole
    {
        return $this->enrolments
            ->first(fn (Enrolment $enrolment) => $enrolment->course_id == $course->id && $enrolment->isCurrent())
            ?->role;
    }

    public function canTeach(Course $course): bool
    {
        return $this->roleIn($course) === CourseRole::Teacher
            || ($this->managesSite() && ! $course->trashed() && RoleSwitch::current($this, $course) === null);
    }

    public function canMark(Course $course): bool
    {
        return $this->canTeach($course) || $this->roleIn($course) === CourseRole::Assistant;
    }

    public function learnsIn(Course $course): bool
    {
        return $this->roleIn($course) === CourseRole::Student;
    }

    /**
     * Includes ended enrolments.
     *
     * @return HasMany<Enrolment, $this>
     */
    public function enrolments(): HasMany
    {
        return $this->hasMany(Enrolment::class);
    }

    /**
     * Courses with an active enrolment.
     *
     * @return BelongsToMany<Course, $this>
     */
    public function courses(): BelongsToMany
    {
        return $this->belongsToMany(Course::class, 'enrolments')
            ->withPivot('id', 'role', 'ended_at', 'completed_at')
            ->withTimestamps()
            ->where(fn (Builder $query) => Enrolment::whereCurrent($query));
    }

    /** @return BelongsToMany<Group, $this> */
    public function groups(): BelongsToMany
    {
        return $this->belongsToMany(Group::class, 'group_members');
    }

    /** @return BelongsToMany<Cohort, $this> */
    public function cohorts(): BelongsToMany
    {
        return $this->belongsToMany(Cohort::class, 'cohort_members');
    }

    /** @return HasMany<ProfileValue, $this> */
    public function profileValues(): HasMany
    {
        return $this->hasMany(ProfileValue::class);
    }

    /** The person's picture, or null to show their initials. Needs no query. */
    public function avatarUrl(): ?string
    {
        return $this->avatar_file_id === null ? null : route('files.show', $this->avatar_file_id);
    }

    /**
     * Courses both people are in now, that this person may open and where they may know about the other: course staff,
     * and the students in their participants list. For site staff: every course the other person is in.
     *
     * @return Collection<int, Course>
     */
    public function coursesSharedWith(User $person): Collection
    {
        $courses = $person->courses()
            ->when(! $this->managesSite(), fn ($query) => $query
                ->whereIn('courses.id', $this->enrolments->filter->isCurrent()->pluck('course_id')))
            ->orderBy('title')
            ->get()
            ->filter(fn (Course $course) => $this->can('view', $course));

        if (! $this->is($person)) {
            $known = Groups::known($this, $courses)->where('user_id', $person->id)->pluck('course_id');
            $courses = $courses->filter(fn (Course $course) => $known->contains($course->id)
                && ($course->pivot->role !== CourseRole::Student->value || $this->can('seeParticipants', $course)));
        }

        return $courses->values();
    }

    /** @return HasMany<UserPreference, $this> */
    public function preferences(): HasMany
    {
        return $this->hasMany(UserPreference::class);
    }

    /** @return HasMany<Submission, $this> */
    public function submissions(): HasMany
    {
        return $this->hasMany(Submission::class);
    }

    /** @return HasMany<QuizAttempt, $this> */
    public function quizAttempts(): HasMany
    {
        return $this->hasMany(QuizAttempt::class);
    }

    /** @return HasMany<Grade, $this> */
    public function grades(): HasMany
    {
        return $this->hasMany(Grade::class);
    }
}
