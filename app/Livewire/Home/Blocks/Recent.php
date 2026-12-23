<?php

namespace App\Livewire\Home\Blocks;

use App\Availability\Availability;
use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** Activities the person opened last. What they may no longer see is left out when reading. */
class Recent extends Component
{
    public function render(): View
    {
        $user = Auth::user()->loadMissing('enrolments');

        return view('livewire.home.blocks.recent', [
            'activities' => Activity::query()
                ->visibleTo($user)
                ->whereNotIn('activities.id', Availability::closedIds($user))
                ->join('recent_items', 'recent_items.activity_id', '=', 'activities.id')
                ->where('recent_items.user_id', $user->id)
                ->orderByDesc('recent_items.visited_at')
                ->select('activities.*')
                ->with(['course', 'section'])
                ->limit(9)
                ->get(),
        ]);
    }
}
