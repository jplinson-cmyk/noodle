<?php

namespace App\Models;

use Database\Factories\RecordSetFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** The settings of a Database activity. */
#[Unguarded]
class RecordSet extends Model
{
    /** @use HasFactory<RecordSetFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'needs_approval' => false,
        'edit_approved' => false,
        'allows_comments' => false,
        'entries_to_complete' => 0,
        'entries_to_view' => 0,
        'max_entries' => 0,
        'sort_by' => 'added',
        'sort_descending' => false,
    ];

    protected function casts(): array
    {
        return [
            'needs_approval' => 'boolean',
            'edit_approved' => 'boolean',
            'allows_comments' => 'boolean',
            'read_only_from' => 'datetime',
            'read_only_until' => 'datetime',
            'sort_descending' => 'boolean',
        ];
    }

    /** Between these dates students may look but not add or change entries. */
    public function isReadOnly(): bool
    {
        return ($this->read_only_from || $this->read_only_until)
            && ! $this->read_only_from?->isFuture()
            && ! $this->read_only_until?->isPast();
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<RecordField, $this> */
    public function fields(): HasMany
    {
        return $this->hasMany(RecordField::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<Record, $this> */
    public function records(): HasMany
    {
        return $this->hasMany(Record::class, 'activity_id');
    }
}
