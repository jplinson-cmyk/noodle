<?php

namespace Addons\Certificates\Models;

use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The settings of one activity: what is on its certificates and who gets one. */
#[Unguarded]
class Certificate extends Model
{
    protected $table = 'certificates';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'design' => 'frame',
        'orientation' => 'landscape',
        'waits_for' => 'access',
        'shows_grade' => false,
    ];

    protected function casts(): array
    {
        return ['shows_grade' => 'boolean'];
    }

    /** An activity that came back from "Deleted items" may have no row. */
    public static function of(Activity $activity): self
    {
        return self::firstOrNew(['activity_id' => $activity->id], self::words());
    }

    /** @return array{title: string, body: string} what a new certificate says */
    public static function words(): array
    {
        return [
            'title' => __('Certificate of completion'),
            'body' => __("This certificate is given to\n\n## {name}\n\nfor finishing the course\n\n### {course}\n\non {date}."),
        ];
    }
}
