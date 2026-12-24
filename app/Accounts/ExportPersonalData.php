<?php

namespace App\Accounts;

use App\Models\Activity;
use App\Models\BadgeAward;
use App\Models\ChoiceAnswer;
use App\Models\DataRequest;
use App\Models\Enrolment;
use App\Models\FeedbackAnswer;
use App\Models\FeedbackResponse;
use App\Models\File;
use App\Models\Grade;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\PolicyAgreement;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Record;
use App\Models\RecordValue;
use App\Models\Submission;
use App\Models\User;
use App\Models\WorkshopSubmission;
use App\Notifications\Accounts\DataReady;
use App\Support\Modules;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;
use ZipArchive;

/** Puts what one person gave this site into a ZIP. Marks appear only when that person may already see them. */
class ExportPersonalData implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public int $timeout = 600;

    public function __construct(public DataRequest $request) {}

    public function handle(): void
    {
        $person = $this->request->user;

        if ($this->request->status !== 'processing' || $person->erased_at) {
            return;
        }

        $path = 'exports/'.Str::random(40).'.zip';
        $temporary = tempnam(sys_get_temp_dir(), 'export');

        try {
            $this->zip($temporary, $person);
            $stream = fopen($temporary, 'rb');
            Storage::disk('local')->put($path, $stream);
            fclose($stream);
        } finally {
            @unlink($temporary);
        }

        // Somebody may have rejected the request, or a second try may have finished it, while this was running.
        if (! $this->close(['status' => 'complete', 'path' => $path])) {
            Storage::disk('local')->delete($path);

            return;
        }

        $person->notify(new DataReady);
    }

    public function failed(): void
    {
        $this->close(['status' => 'failed']);
    }

    /** @param  array<string, string>  $result */
    private function close(array $result): bool
    {
        return DataRequest::whereKey($this->request->id)->where('status', 'processing')
            ->update($result + ['completed_at' => now()]) === 1;
    }

    private function zip(string $to, User $person): void
    {
        $zip = new ZipArchive;

        if ($zip->open($to, ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('The ZIP file could not be created.');
        }

        $zip->addFromString('data.json', json_encode(
            self::data($person),
            JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR,
        ));

        foreach ($this->files($person) as $file) {
            if (Storage::disk($file->disk)->exists($file->path)) {
                $zip->addFile(Storage::disk($file->disk)->path($file->path), "files/{$file->id}-{$file->name}");
            }
        }

        if (! $zip->close()) {
            throw new RuntimeException('The ZIP file could not be written.');
        }
    }

    /** @return iterable<File> own work, private files, picture and files in what the person wrote, but not feedback written for others */
    private function files(User $person): iterable
    {
        return File::where('uploaded_by', $person->id)
            ->whereIn('attachable_type', ['user', 'submission', 'post', 'quiz_attempt', 'glossary_entry', 'record', 'wiki_page', 'workshop_submission'])
            ->where('collection', '!=', 'feedback')
            ->get();
    }

    /** @return array<string, mixed> */
    public static function data(User $person): array
    {
        $title = fn (?Activity $activity) => $activity?->title;

        return [
            'exported_at' => now()->toIso8601String(),
            'account' => $person->only([
                'name', 'email', 'timezone', 'country', 'city', 'description', 'interests', 'web_page', 'phone',
                'email_notifications', 'created_at', 'last_login_at', 'last_access_at',
            ]),
            'profile_fields' => collect(CustomFields::shownOn($person, $person))->pluck('value', 'label')->all(),
            'preferences' => $person->preferences()->pluck('value', 'name')->all(),
            'courses' => $person->enrolments()->with('course')->get()->map(fn (Enrolment $enrolment) => [
                'course' => $enrolment->course?->title,
                'role' => $enrolment->role->value,
                'since' => $enrolment->created_at,
                'ended_at' => $enrolment->ended_at,
                'completed_at' => $enrolment->completed_at,
            ])->all(),
            'submissions' => $person->submissions()->with('activity')->get()->map(fn (Submission $submission) => [
                'assignment' => $title($submission->activity),
                'number' => $submission->number,
                'submitted_at' => $submission->submitted_at,
                'text' => $submission->body,
            ])->all(),
            'quiz_attempts' => $person->quizAttempts()->with(['activity', 'answers'])->get()->map(fn (QuizAttempt $attempt) => [
                'quiz' => $title($attempt->activity),
                'number' => $attempt->number,
                'started_at' => $attempt->started_at,
                'submitted_at' => $attempt->submitted_at,
                'answers' => $attempt->answers->pluck('response')->all(),
            ])->all(),
            'marks' => $person->grades()->with(['gradeItem.course', 'gradeItem.activity'])->get()
                ->filter(fn (Grade $grade) => Gate::forUser($person)->allows('view', $grade))
                ->map(fn (Grade $grade) => [
                    'course' => $grade->gradeItem->course->title,
                    'item' => $grade->gradeItem->title ?? $title($grade->gradeItem->activity),
                    'points' => $grade->points,
                    'feedback' => $grade->feedback,
                ])->values()->all(),
            'forum_posts' => Post::where('user_id', $person->id)->with('discussion')->get()->map(fn (Post $post) => [
                'discussion' => $post->discussion?->title,
                'written_at' => $post->created_at,
                'text' => $post->body,
            ])->all(),
            'feedback_answers' => FeedbackResponse::where('user_id', $person->id)->with(['activity', 'answers.item'])->get()->map(fn (FeedbackResponse $response) => [
                'feedback' => $title($response->activity),
                'submitted_at' => $response->submitted_at,
                'answers' => $response->answers->map(fn (FeedbackAnswer $answer) => ['question' => $answer->item?->prompt, 'answer' => $answer->value])->all(),
            ])->all(),
            'choices' => ChoiceAnswer::where('user_id', $person->id)->with(['activity', 'option'])->get()->map(fn (ChoiceAnswer $answer) => [
                'choice' => $title($answer->activity),
                'answer' => $answer->option?->text,
                'answered_at' => $answer->created_at,
            ])->all(),
            // Without scores: those that are released are in "marks".
            'lesson_attempts' => LessonAttempt::where('user_id', $person->id)->with(['activity', 'answers.page'])->get()->map(fn (LessonAttempt $attempt) => [
                'lesson' => $title($attempt->activity),
                'number' => $attempt->number,
                'started_at' => $attempt->started_at,
                'finished_at' => $attempt->finished_at,
                'answers' => $attempt->answers->map(fn (LessonAnswer $answer) => ['page' => $answer->page?->title, 'answer' => $answer->response])->all(),
            ])->all(),
            'workshop_submissions' => WorkshopSubmission::where('user_id', $person->id)->with('activity')->get()->map(fn (WorkshopSubmission $work) => [
                'workshop' => $title($work->activity),
                'title' => $work->title,
                'submitted_at' => $work->submitted_at,
                'text' => $work->body,
            ])->all(),
            'workshop_assessments_written' => DB::table('workshop_assessments')->where('user_id', $person->id)->whereNotNull('assessed_at')
                ->orderBy('id')->get(['assessed_at', 'feedback'])->all(),
            'database_entries' => Record::where('user_id', $person->id)->with(['activity', 'values.field'])->get()->map(fn (Record $record) => [
                'database' => $title($record->activity),
                'written_at' => $record->created_at,
                'values' => $record->values->map(fn (RecordValue $value) => ['field' => $value->field?->name, 'value' => $value->value])->all(),
            ])->all(),
            'glossary_entries' => DB::table('glossary_entries')->where('user_id', $person->id)->whereNull('deleted_at')
                ->orderBy('id')->get(['created_at', 'concept', 'definition'])->all(),
            'wiki_edits' => DB::table('wiki_versions')->join('wiki_pages', 'wiki_pages.id', '=', 'wiki_versions.wiki_page_id')
                ->where('wiki_versions.user_id', $person->id)->orderBy('wiki_versions.id')
                ->get(['wiki_versions.created_at', 'wiki_pages.title', 'wiki_versions.body'])->all(),
            'comments' => collect(['glossary_comments', 'record_comments', 'wiki_comments', 'submission_comments'])
                ->mapWithKeys(fn (string $table) => [$table => DB::table($table)->where('user_id', $person->id)->orderBy('id')->get(['created_at', 'body'])->all()])->all(),
            'badges' => BadgeAward::where('user_id', $person->id)->with('badge')->get()->map(fn (BadgeAward $award) => [
                'badge' => $award->badge?->name,
                'awarded_at' => $award->awarded_at,
            ])->all(),
            'messages_sent' => DB::table('messages')->where('sender_id', $person->id)->orderBy('id')->get(['created_at', 'body'])->all(),
            'calendar_events' => DB::table('calendar_events')->where('user_id', $person->id)->where('type', 'user')
                ->orderBy('starts_at')->get(['title', 'description', 'location', 'starts_at', 'ends_at'])->all(),
            'policies_agreed' => PolicyAgreement::where('user_id', $person->id)->with('policy')->get()->map(fn (PolicyAgreement $agreement) => [
                'policy' => $agreement->policy->title,
                'version' => $agreement->version,
                'agreed_at' => $agreement->agreed_at,
            ])->all(),
            'sign_ins' => DB::table('audit_events')->where('user_id', $person->id)->where('name', 'user.login')
                ->orderBy('id')->get(['created_at', 'ip_address'])->all(),
        ] + array_merge(...array_map(fn (callable $own): array => $own($person), Modules::get('own_data')));
    }
}
