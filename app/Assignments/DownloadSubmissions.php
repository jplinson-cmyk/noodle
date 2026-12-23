<?php

namespace App\Assignments;

use App\Audit\Audit;
use App\Models\Activity;
use App\Models\Submission;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use ZipArchive;

/** One ZIP file with a folder for each student: the sent work, or with ?feedback=1 the feedback files and a list of grades. */
final class DownloadSubmissions
{
    public function __invoke(Request $request, Activity $activity): BinaryFileResponse
    {
        abort_if($activity->type !== 'assignment' || $activity->course === null, 404);
        Gate::authorize('view', $activity);
        Gate::authorize('viewGradebook', $activity->course);

        $feedback = $request->boolean('feedback');
        // The roster holds only students this person may see, and no names while they are hidden.
        $only = $request->input('only') ?? '';
        abort_unless(is_string($only), 404);
        $only = array_filter(explode(',', $only));
        $rows = Roster::for($activity, $request->user(), active: ! $request->boolean('left'))->filter(fn (Row $row) => $only === [] || in_array($row->key, $only, true));

        if (! $feedback) {
            $rows = $rows->filter(fn (Row $row) => $row->sent !== null)->unique(fn (Row $row) => $row->sent->id);
        }

        abort_if($rows->isEmpty(), 404);

        // Feedback can sit on a row whose draft was never sent, so the text is read for sent work only.
        $works = Submission::query()->with(['files' => fn ($q) => $q->where('collection', $feedback ? 'feedback' : 'work')])
            ->whereKey($rows->map(fn (Row $row) => ($feedback ? $row->work() : $row->sent)?->id)->filter()->values())
            ->get($feedback ? ['id'] : ['id', 'body'])->keyBy('id');

        // shortcut: the ZIP is built while the browser waits; move it to a queued job if a class sends more than about 1 GB.
        $path = tempnam(sys_get_temp_dir(), 'zip');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);

        if ($feedback) {
            ob_start();
            Worksheet::download($activity, $rows)->sendContent();
            $zip->addFromString('grades.csv', ob_get_clean());
        }

        foreach ($rows as $row) {
            $work = $works->get(($feedback ? $row->work() : $row->sent)?->id);

            if ($work === null || ($feedback && $work->files->isEmpty())) {
                continue;
            }

            $team = ! $feedback && $row->sent->group_id !== null;
            $folder = Str::slug($team && $row->group ? $row->group->name : $row->name).'-'.($team ? 'group' : $row->key);
            $zip->addEmptyDir($folder);

            if (filled($work->body)) {
                $zip->addFromString("$folder/online-text.md", $work->body);
            }

            foreach ($work->files->values() as $index => $file) {
                // The number keeps two files with the same name apart.
                $name = $folder.'/'.($index + 1).'-'.$file->name;
                $disk = Storage::disk($file->disk);

                // One lost file must not cost the teacher all the others, nor go unnoticed.
                $disk->exists($file->path)
                    ? $zip->addFile($disk->path($file->path), $name)
                    : $zip->addFromString($name.'-MISSING.txt', __('The file ":name" is no longer on the server.', ['name' => $file->name]));
            }
        }

        $zip->close();
        Audit::log('submissions.downloaded', $activity, $activity->course, ['feedback' => $feedback]);

        return response()->download($path, Str::slug($activity->title).($feedback ? '-feedback.zip' : '-submissions.zip'))->deleteFileAfterSend();
    }
}
