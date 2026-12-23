<?php

namespace App\Quizzes;

use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Course;
use App\Models\File;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use Closure;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Files a student adds to an essay answer. They hang on the attempt, and response['files'] of the answer lists
 * them as [['id', 'name', 'size']], so reviews and reports need no extra query.
 */
class EssayFiles
{
    /** What "unlimited" means here. */
    private const MOST = 20;

    /**
     * How many files this question takes. 0 = none.
     *
     * @param  array<string, mixed>  $question  the snapshot
     */
    public static function most(array $question): int
    {
        $allowed = $question['attachments'] ?? 0;

        return $allowed < 0 || ($allowed === 0 && ($question['format'] ?? '') === 'editor_files') ? self::MOST : $allowed;
    }

    /**
     * The rules of this question in words, for the student.
     *
     * @param  array<string, mixed>  $question
     */
    public static function describe(array $question): string
    {
        $needed = $question['attachments_required'] ?? 0;

        return implode(' ', array_filter([
            trans_choice('You can add :count file.|You can add up to :count files.', self::most($question)),
            $needed ? trans_choice('At least :count file is needed.|At least :count files are needed.', $needed) : null,
            ($question['file_types'] ?? []) ? __('Accepted types: :types.', ['types' => implode(', ', $question['file_types'])]) : null,
            isset($question['max_file_mb']) ? __('Up to :size MB each.', ['size' => $question['max_file_mb']]) : null,
        ]));
    }

    /**
     * Checks and keeps new files. Callers authorise first.
     *
     * @param  array<UploadedFile>  $uploads
     */
    public static function add(QuizAnswer $answer, array $uploads, User $by): void
    {
        self::change($answer, function (array $files, QuizAttempt $attempt) use ($answer, $uploads, $by) {
            self::check($attempt->activity->course, $answer->question, $uploads, count($files));

            return [...$files, ...array_map(
                fn (UploadedFile $upload) => FileStore::store($attempt, $upload, 'work', $by)->only('id', 'name', 'size'),
                array_values($uploads),
            )];
        });
    }

    public static function remove(QuizAnswer $answer, int $id): void
    {
        self::change($answer, function (array $files, QuizAttempt $attempt) use ($id) {
            abort_unless(in_array($id, array_column($files, 'id'), true), 404);
            FileStore::delete($attempt->files()->findOrFail($id));

            return array_values(array_filter($files, fn (array $file) => $file['id'] !== $id));
        });
    }

    /**
     * The same answer with its own copies of the files, for an attempt that builds on the last one.
     *
     * @param  array<string, mixed>  $response
     * @return array<string, mixed>
     */
    public static function copy(array $response, QuizAttempt $to): array
    {
        $links = $files = [];

        // Only the student's own: an answer restored from a backup can hold ids that belong to someone else here.
        $own = File::where('attachable_type', $to->getMorphClass())->whereIn('attachable_id', QuizAttempt::where('user_id', $to->user_id)->select('id'));

        foreach ($own->findMany(array_column($response['files'], 'id')) as $file) {
            $copy = FileStore::copy($file, $to);
            $files[] = $copy->only('id', 'name', 'size');
            // With the bracket that ends a link, so that file 1 is not found inside file 12.
            $links[self::url($file->id).')'] = self::url($copy->id).')';
        }

        return ['text' => strtr($response['text'] ?? '', $links), 'files' => $files];
    }

    /** Whoever may see the attempt may open its files. */
    public function __invoke(File $file): StreamedResponse
    {
        $attempt = $file->attachable;
        abort_unless($attempt instanceof QuizAttempt, 404);
        Gate::authorize('view', $attempt);

        $disk = Storage::disk($file->disk);
        abort_unless($disk->exists($file->path), 404);

        return $disk->download($file->path, $file->name, ['Content-Type' => $file->mime, 'X-Content-Type-Options' => 'nosniff']);
    }

    /** Without the host, so text that holds it survives a move to another domain. */
    public static function url(int $id): string
    {
        return route('quizzes.answers.file', $id, absolute: false);
    }

    /** @param  callable(list<array<string, mixed>>, QuizAttempt): list<array<string, mixed>>  $change */
    private static function change(QuizAnswer $answer, callable $change): void
    {
        DB::transaction(function () use ($answer, $change) {
            // The same lock as Attempts::save(), so that text saved at the same moment is not overwritten.
            $attempt = QuizAttempt::lockForUpdate()->findOrFail($answer->quiz_attempt_id);
            $response = $answer->refresh()->response ?? [];

            Attempts::save($answer, [...$response, 'files' => $change($response['files'] ?? [], $attempt)]);
        });
    }

    /**
     * @param  array<string, mixed>  $question
     * @param  array<UploadedFile>  $uploads
     */
    private static function check(Course $course, array $question, array $uploads, int $kept): void
    {
        $most = self::most($question);
        $types = $question['file_types'] ?? [];
        $megabytes = $question['max_file_mb'] ?? null;

        Validator::make(['uploads' => $uploads], [
            'uploads' => ['array', 'max:'.max(0, $most - $kept)],
            'uploads.*' => ['bail', new AllowedFile($course), function (string $attribute, UploadedFile $file, Closure $fail) use ($types, $megabytes) {
                $name = $file->getClientOriginalName();

                if ($types && ! in_array(Str::lower($file->getClientOriginalExtension()), $types, true)) {
                    $fail(__(':name cannot be used here. This question takes: :types.', ['name' => $name, 'types' => implode(', ', $types)]));
                }

                if ($megabytes !== null && $file->getSize() > $megabytes * 1024 * 1024) {
                    $fail(__(':name is too large. The limit is :limit MB.', ['name' => $name, 'limit' => $megabytes]));
                }
            }],
        ], ['uploads.max' => trans_choice('{0}This question takes no files.|{1}You can add 1 file.|[2,*]You can add up to :count files.', $most)])->validate();
    }
}
