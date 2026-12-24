<?php

namespace Addons\Appointments;

use Addons\Appointments\Models\Book;
use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use App\Activities\ActivityType;
use App\Models\Activity;
use Illuminate\Database\Eloquent\Builder;

class AppointmentsType extends ActivityType
{
    private const SETTINGS = ['max_bookings', 'cancel_hours', 'shows_names'];

    public function key(): string
    {
        return 'appointments';
    }

    public function label(): string
    {
        return __('Appointments');
    }

    public function description(): string
    {
        return __('Students book a time with a teacher, for example for an oral exam or a talk.');
    }

    public function icon(): string
    {
        return 'calendar-days';
    }

    public function category(): string
    {
        return 'communication';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Book a time') : parent::completionLabel($rule);
    }

    public function dateLabels(): array
    {
        return ['opens_at' => __('Booking opens'), 'due_at' => __('Book before'), 'closes_at' => __('Booking closes')];
    }

    public function defaults(): array
    {
        return (new Book)->only(self::SETTINGS);
    }

    public function rules(): array
    {
        return [
            'max_bookings' => ['required', 'integer', 'between:1,100'],
            'cancel_hours' => ['required', 'integer', 'between:0,720'],
            'shows_names' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'appointments::settings';
    }

    public function load(Activity $a): array
    {
        return Book::of($a)->only(self::SETTINGS);
    }

    public function save(Activity $a, array $settings): void
    {
        Book::of($a)->fill(collect($settings)->only(self::SETTINGS)->all())->save();
    }

    public function component(): string
    {
        return 'appointments::view';
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Bookings'), 'url' => route('appointments.list', $a)]];
    }

    public function reset(Activity $a): void
    {
        $slots = Slot::where('activity_id', $a->id);
        (clone $slots)->orderBy('id')->lockForUpdate()->get('id'); // nobody books one while they go

        Booking::whereIn('appointments_slot_id', (clone $slots)->select('id'))->delete();
        $slots->delete();
    }

    public function submitters(Activity $a): array
    {
        return Booking::whereHas('slot', fn (Builder $slot) => $slot->where('activity_id', $a->id))->distinct()->pluck('user_id')->all();
    }
}
