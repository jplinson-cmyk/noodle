<?php

namespace Addons\Appointments\Livewire;

use Addons\Appointments\Models\Slot;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The dashboard block: the next five appointments of a student or a member of staff. */
class Upcoming extends Component
{
    public function render(): View
    {
        $user = Auth::user();

        return view('appointments::livewire.upcoming', [
            'user' => $user,
            'appointments' => Slot::where('starts_at', '>', now())
                ->where(fn (Builder $mine) => $mine
                    ->whereHas('bookings', fn (Builder $booking) => $booking->where('user_id', $user->id))
                    ->orWhere(fn (Builder $hosted) => $hosted->where('host_id', $user->id)->has('bookings')))
                ->whereHas('activity', fn (Builder $activity) => $activity->visibleTo($user))
                ->with(['activity', 'host:id,name'])->withCount('bookings')
                ->orderBy('starts_at')->orderBy('id')->limit(5)->get(),
        ]);
    }
}
