<?php

namespace App\Models;

use Database\Factories\GroupFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

/** Change through App\Groups\Groups. */
#[Unguarded]
#[Hidden(['enrolment_key'])]
class Group extends Model
{
    /** @use HasFactory<GroupFactory> */
    use HasFactory;

    protected $attributes = [
        'messaging' => false,
        'visibility' => 'all',
    ];

    protected function casts(): array
    {
        return [
            'enrolment_key' => 'encrypted',
            'messaging' => 'boolean',
        ];
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return BelongsToMany<User, $this> */
    public function members(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'group_members')->withPivot('added_at');
    }

    /** @return BelongsToMany<Grouping, $this> */
    public function groupings(): BelongsToMany
    {
        return $this->belongsToMany(Grouping::class, 'grouping_groups');
    }
}
