<?php

namespace App\Resources;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Models\Activity;
use Illuminate\Http\RedirectResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

/** Where the course page sends people: straight to the website or file, unless it is shown inside its own page. */
class OpenResource
{
    public function __invoke(Activity $activity): RedirectResponse
    {
        Gate::authorize('view', $activity);

        $file = $activity->type === 'file' ? $activity->files()->where('collection', 'content')->first() : null;

        $target = match (true) {
            $activity->type === 'link' && $activity->link && $activity->link->display !== 'embed' => $activity->link->url,
            $file !== null => match ($activity->fileDisplay($file)) {
                'embed' => null,
                'download' => route('files.download', $file),
                default => route('files.show', $file),
            },
            default => null,
        };

        if ($target === null) {
            return redirect()->route('activities.show', $activity);
        }

        Completion::record($activity, Auth::user(), 'viewed');
        Audit::log('activity.viewed', $activity, $activity->course);

        return redirect()->away($target);
    }
}
