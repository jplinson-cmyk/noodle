<?php

namespace App\Resources;

use App\Models\Activity;
use App\People\Download;
use App\Support\Csv;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** The responses of a Choice as CSV: one line for each option a person picked. */
class ExportAnswers
{
    public function __invoke(Request $request, Activity $activity): StreamedResponse
    {
        abort_unless($activity->type === 'choice', 404);
        Gate::authorize('viewReports', $activity->course);
        Download::start('choice_responses.downloaded', $activity, $activity->course);

        $answers = Answers::countable($activity, $request->user(), $request->integer('group') ?: null)
            ->with('user', 'option')->get()
            ->sortBy(fn ($answer) => Str::lower($answer->user->name).' '.sprintf('%05d', $answer->option->position));

        return response()->streamDownload(function () use ($answers) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.
            $this->line($out, [__('Name'), __('Email'), __('Choice'), __('Answered (UTC)')]);

            foreach ($answers as $answer) {
                $this->line($out, [$answer->user->name, $answer->user->email, $answer->option->text, $answer->created_at->format('Y-m-d H:i')]);
            }

            fclose($out);
        }, (Str::slug($activity->title) ?: 'choice').'-responses.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * A quote in front stops a spreadsheet from running a name or option as a formula.
     *
     * @param  resource  $out
     * @param  list<string>  $cells
     */
    private function line($out, array $cells): void
    {
        fputcsv($out, array_map(fn (string $cell) => Csv::cell($cell), $cells), ',', '"', '');
    }
}
