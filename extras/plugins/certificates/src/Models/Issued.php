<?php

namespace Addons\Certificates\Models;

use App\Models\Activity;
use App\Models\User;
use App\Settings\Settings;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One certificate of one person. The name, the course and the grade stay as they were on that day.
 *
 * @property CarbonInterface $issued_at
 * @property CarbonInterface|null $withdrawn_at
 */
#[Unguarded]
class Issued extends Model
{
    protected $table = 'certificates_issued';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['issued_at' => 'datetime', 'withdrawn_at' => 'datetime'];
    }

    /** People keep their certificate when the activity is deleted. @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class)->withTrashed();
    }

    /** @return BelongsTo<Certificate, $this> the settings */
    public function certificate(): BelongsTo
    {
        return $this->belongsTo(Certificate::class, 'activity_id', 'activity_id')->withDefault(Certificate::words());
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** Whether there is a sheet to print: not withdrawn, and the name is still on it. */
    public function prints(): bool
    {
        return $this->withdrawn_at === null && $this->student_name !== null;
    }

    /** In the time zone of the site, so that everybody reads the same date on paper and on the check page. */
    public function day(): string
    {
        return $this->issued_at->copy()->setTimezone(Settings::get('timezone'))->translatedFormat('j F Y');
    }

    /** In groups of four, for people who type it over. */
    public function spacedCode(): string
    {
        return implode('-', str_split($this->code, 4));
    }
}
