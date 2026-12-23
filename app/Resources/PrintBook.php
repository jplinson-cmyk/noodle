<?php

namespace App\Resources;

use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;

/** The whole book, or one chapter with its subchapters, on one plain page. */
class PrintBook
{
    public function __invoke(Request $request, Activity $activity): View
    {
        abort_unless($activity->type === 'book', 404);
        Gate::authorize('view', $activity);

        // Printed copies are handed out, so hidden chapters stay out for staff too.
        $rows = Chapters::outline($activity->book, staff: false, withText: true);
        $one = $request->integer('chapter');

        if ($one) {
            abort_unless($rows->has($one), 404);

            $rows = $rows->skipUntil(fn (array $row) => $row['chapter']->id === $one)->values();
            $rows = $rows->take(1)->concat($rows[0]['chapter']->is_subchapter ? [] : $rows->skip(1)->takeWhile(fn (array $row) => $row['chapter']->is_subchapter));
        }

        return view('livewire.resources.print-book', ['activity' => $activity, 'book' => $activity->book, 'rows' => $rows, 'whole' => ! $one]);
    }
}
