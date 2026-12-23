<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** The settings of a survey activity. */
#[Unguarded]
class Feedback extends Model
{
    protected $table = 'feedbacks';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'is_anonymous' => true,
        'allows_many' => false,
        'notifies_staff' => false,
        'numbers_questions' => true,
        'shows_analysis' => false,
    ];

    protected function casts(): array
    {
        return [
            'is_anonymous' => 'boolean',
            'allows_many' => 'boolean',
            'notifies_staff' => 'boolean',
            'numbers_questions' => 'boolean',
            'shows_analysis' => 'boolean',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<FeedbackItem, $this> */
    public function items(): HasMany
    {
        return $this->hasMany(FeedbackItem::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<FeedbackResponse, $this> */
    public function responses(): HasMany
    {
        return $this->hasMany(FeedbackResponse::class, 'activity_id');
    }

    /**
     * Everyone who has answered. Never linked to their answers.
     *
     * @return BelongsToMany<User, $this>
     */
    public function respondents(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'feedback_respondents', 'activity_id', 'user_id');
    }
}
