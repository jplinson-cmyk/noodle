<?php

namespace App\Glossary;

use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;

/** Every approved entry on one plain page. */
class PrintGlossary
{
    public function __invoke(Request $request, Activity $activity): View
    {
        abort_unless($activity->type === 'glossary', 404);
        Gate::authorize('view', $activity);
        abort_unless($activity->glossary->allows_print || $request->user()->canMark($activity->course), 403);

        return view('livewire.glossary.print', [
            'activity' => $activity,
            'withAuthor' => GlossaryType::namesAuthors($activity->glossary),
            // shortcut: one page for the whole glossary, add a letter filter when one grows past a few thousand entries.
            'entries' => $activity->glossary->entries()->where('is_approved', true)->with(['aliases', 'user'])->orderBy('sort_key')->orderBy('id')->get(),
        ]);
    }
}
