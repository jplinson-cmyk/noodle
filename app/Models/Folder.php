<?php

namespace App\Models;

use Database\Factories\FolderFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Its files belong to the activity, collection "folder", and files.folder holds the sub-folder. */
#[Unguarded]
class Folder extends Model
{
    /** @use HasFactory<FolderFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['inline' => false, 'show_expanded' => true, 'show_download' => true];

    protected function casts(): array
    {
        return ['inline' => 'boolean', 'show_expanded' => 'boolean', 'show_download' => 'boolean'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }
}
