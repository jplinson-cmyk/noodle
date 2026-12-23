<?php

namespace App\Audit;

use App\Models\AuditEvent;
use App\Models\Course;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Auth;

final class Audit
{
    /**
     * The person is whoever is signed in; nobody means the system did it.
     *
     * @param  array<string, mixed>  $data
     */
    public static function log(string $name, ?Model $subject = null, ?Course $course = null, array $data = []): void
    {
        (new AuditEvent)->forceFill([
            'name' => $name,
            'user_id' => Auth::id(),
            'course_id' => $course?->getKey(),
            'subject_type' => $subject?->getMorphClass(),
            'subject_id' => $subject?->getKey(),
            'data' => $data ?: null,
            'ip_address' => in_array($name, AuditEvent::SIGN_INS, true) ? request()->ip() : null,
        ])->save();
    }
}
