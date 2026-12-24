<?php

namespace Addons\Appointments\Models;

use App\Livewire\Calendar\CalendarSettings;
use App\Livewire\Calendar\Entries;
use App\Models\Activity;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One time that people can book. The host is the member of staff they meet. */
#[Unguarded]
class Slot extends Model
{
    protected $table = 'appointments_slots';

    protected function casts(): array
    {
        return ['starts_at' => 'datetime'];
    }

    /**
     * The times this member of staff looks after: all of them for a teacher, only their own for an assistant.
     *
     * @return Builder<self>
     */
    public static function of(Activity $activity, User $staff): Builder
    {
        return self::where('activity_id', $activity->id)
            ->when(! $staff->canTeach($activity->course), fn (Builder $query) => $query->where('host_id', $staff->id));
    }

    /**
     * Times to come with a place left.
     *
     * @param  Builder<self>  $query
     */
    public function scopeFree(Builder $query): void
    {
        $query->where('starts_at', '>', now())
            ->where('places', '>', Booking::selectRaw('count(*)')->whereColumn('appointments_slot_id', 'appointments_slots.id'));
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<User, $this> */
    public function host(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return HasMany<Booking, $this> */
    public function bookings(): HasMany
    {
        return $this->hasMany(Booking::class, 'appointments_slot_id')->orderBy('id');
    }

    public function ends(): CarbonInterface
    {
        return $this->starts_at->addMinutes($this->minutes);
    }

    /** "10:00 – 10:20" on this person's clock. */
    public function clock(User $reader): string
    {
        return collect([$this->starts_at, $this->ends()])->map(fn (CarbonInterface $at) => CalendarSettings::time(Entries::local($at, $reader), $reader))->implode(' – ');
    }

    /** "Monday, 5 January" */
    public function day(User $reader): string
    {
        return Entries::local($this->starts_at, $reader)->translatedFormat('l, j F');
    }

    /** The last moment a student can still take their own booking back. */
    public function cancelUntil(Book $book): CarbonInterface
    {
        return $this->starts_at->subHours($book->cancel_hours);
    }

    /** Whether "place" is an address to click on, such as that of a video call. */
    public function isOnline(): bool
    {
        return preg_match('~^https://\S+$~D', (string) $this->place) === 1;
    }
}
