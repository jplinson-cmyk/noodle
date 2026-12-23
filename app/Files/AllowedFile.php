<?php

namespace App\Files;

use App\Models\Course;
use App\Settings\Settings;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;

/** Size and type rules for every upload. Use it on each file: ['uploads.*' => [new AllowedFile($course)]]. Outside a course there is only the site limit. */
class AllowedFile implements ValidationRule
{
    private const EXTENSIONS = [
        'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'md', 'csv',
        'jpg', 'jpeg', 'png', 'gif', 'webp',
        'mp3', 'm4a', 'wav', 'ogg', 'mp4', 'webm', 'mov',
        'zip',
    ];

    /** What the content may look like. text/* covers plain prose that detection mistakes for source code. */
    private const TYPES = [
        'text/*', 'audio/*', 'video/*', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
        'application/pdf', 'application/rtf', 'application/csv', 'application/zip', 'application/x-zip-compressed',
        'application/msword', 'application/vnd.ms-*', 'application/vnd.openxmlformats-officedocument.*',
        'application/vnd.oasis.opendocument.*', 'application/CDFV2*', 'application/x-ole-storage', 'application/ogg',
        'application/mp4', 'application/json',
    ];

    public function __construct(private readonly ?Course $course = null) {}

    /** In MB. A course can lower the site limit, never raise it. */
    public static function limit(?Course $course = null): int
    {
        return min(array_filter([(int) Settings::get('max_upload_mb'), $course?->max_upload_mb]));
    }

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        $name = $value instanceof UploadedFile ? $value->getClientOriginalName() : '';

        // Livewire calls every upload valid. One that is gone (it keeps them for a day) has lost its name too, and gives random bytes.
        if (! $value instanceof UploadedFile || ! $value->isValid() || ! mb_check_encoding($name, 'UTF-8')) {
            $fail(__('The file could not be uploaded.'));

            return;
        }

        $limit = self::limit($this->course);

        if ($value->getSize() > $limit * 1024 * 1024) {
            $fail(__(':name is too large. The limit is :limit MB.', ['name' => $name, 'limit' => $limit]));
        }

        $extension = Str::lower($value->getClientOriginalExtension());
        // Plain text that starts with a line like "Date: ..." is taken for an email.
        $email = $value->getMimeType() === 'message/rfc822' && in_array($extension, ['txt', 'md', 'csv'], true);

        if (! in_array($extension, self::EXTENSIONS, true)
            || (! $email && ! Str::is(self::TYPES, $value->getMimeType()))
            || $value->getMimeType() === 'text/html') {
            $fail(__(':name is not an allowed type of file. Use a document, image, audio, video, text or ZIP file.', ['name' => $name]));
        }
    }
}
