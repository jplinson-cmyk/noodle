<?php

namespace App\Lti;

use App\Models\Activity;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Gate;

/** The first step into a tool: a page that sends the signed form at once. */
class LaunchTool
{
    public function __invoke(Request $request, Activity $activity): Response
    {
        abort_unless($activity->type === 'lti', 404);
        Gate::authorize('view', $activity);
        $tool = Launch::tool($activity);
        abort_unless($tool !== null, 404);

        return response()->view('livewire.lti.send', Launch::form($activity, $tool, $request->user()) + ['title' => $activity->title])
            ->header('Cache-Control', 'no-store');
    }
}
