<?php

use Addons\Appointments\AppointmentsType;
use Addons\Appointments\Bookings;
use Addons\Appointments\Models\Book;
use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use Addons\Appointments\Reminders;
use App\Models\User;
use Illuminate\Console\Scheduling\Schedule;

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Bookings::erase($user);
    }
});

return [
    'activity_types' => [AppointmentsType::class],
    'notification_types' => [
        ['key' => 'appointments.changed', 'group' => 'Course', 'label' => 'A time you booked was cancelled or moved', 'mail' => true],
        ['key' => 'appointments.reminder', 'group' => 'Course', 'label' => 'A reminder the day before an appointment', 'mail' => true],
    ],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(function (): void {
            Reminders::send();
        })->hourly()->name('appointments-reminders')->withoutOverlapping();
    },
    'blocks' => ['appointments' => ['label' => 'My appointments', 'component' => 'appointments::upcoming']],
    'content_tables' => ['appointments_books' => ['activities', 'activity_id', Book::class]],
    'people_tables' => [
        'appointments_slots' => ['activities', 'activity_id', Slot::class],
        'appointments_bookings' => ['appointments_slots', 'appointments_slot_id', Booking::class],
    ],
    'own_data' => [fn (User $user): array => ['appointments' => Bookings::ownData($user)]],
];
