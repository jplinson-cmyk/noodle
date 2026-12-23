<?php

namespace App\Feedback;

use App\Models\Activity;
use App\Models\FeedbackResponse;
use App\People\Download;
use App\Support\Csv;
use App\Support\LocalTime;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Every response as a CSV file that spreadsheets open. */
class ExportResponses
{
    public function __invoke(Request $request, Activity $activity): StreamedResponse
    {
        abort_unless($activity->type === 'feedback', 404);
        Gate::authorize('view', $activity);
        Gate::authorize('viewReports', $activity->course);
        Download::start('feedback_responses.downloaded', $activity, $activity->course);

        $items = $activity->feedback->items->whereIn('type', [...Questions::ASKED, 'information'])->values();
        $responses = Analysis::responses($activity, $request->user());

        return response()->streamDownload(function () use ($items, $responses) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.

            $this->line($out, [__('Name'), __('Date'), ...$items->map(fn ($item) => $item->label ?: Str::squish($item->prompt))]);

            $place = 0;
            $responses->with(['user:id,name', 'answers'])->orderBy('number')->chunk(200, function ($chunk) use ($out, $items, &$place) {
                foreach ($chunk as $response) {
                    $this->line($out, [
                        $response->displayName(++$place),
                        $this->date($response),
                        ...array_values(Responses::texts($response, $items)),
                    ]);
                }
            });

            fclose($out);
        }, Str::slug($activity->title ?: 'feedback').'-responses.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /** Not for an anonymous answer: next to a list of who was here that day, it tells whose it is. */
    private function date(FeedbackResponse $response): ?string
    {
        return $response->user_id === null ? null : LocalTime::display($response->submitted_at);
    }

    /**
     * A quote in front stops a spreadsheet from running an answer as a formula. Plain numbers stay numbers.
     *
     * @param  resource  $out
     * @param  list<?string>  $cells
     */
    private function line($out, array $cells): void
    {
        fputcsv($out, array_map(
            fn (?string $cell, int $i) => $i > 0 && is_numeric($cell) ? $cell : Csv::cell((string) $cell),
            $cells,
            array_keys($cells),
        ), ',', '"', '');
    }
}
