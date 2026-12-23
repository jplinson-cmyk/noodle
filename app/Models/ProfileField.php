<?php

namespace App\Models;

use Database\Factories\ProfileFieldFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * An extra question about a person that this site asks. Read and write answers through App\Accounts\CustomFields.
 *
 * @property list<string>|null $options choices of a menu
 */
#[Unguarded]
class ProfileField extends Model
{
    /** @use HasFactory<ProfileFieldFactory> */
    use HasFactory;

    public const TYPES = [
        'text' => 'Short text',
        'textarea' => 'Long text',
        'checkbox' => 'Tick box',
        'menu' => 'Menu of choices',
        'date' => 'Date',
    ];

    /** Kinds where "nobody else has this answer" makes sense. */
    public const UNIQUE_TYPES = ['text', 'textarea'];

    public const VISIBILITIES = [
        'user' => 'The person and site staff',
        'everyone' => 'Everyone who can open the profile',
        'hidden' => 'Site staff only',
    ];

    protected $attributes = ['required' => false, 'locked' => false, 'visibility' => 'user', 'position' => 0, 'unique_values' => false, 'on_signup' => false];

    protected function casts(): array
    {
        return ['options' => 'array', 'required' => 'boolean', 'locked' => 'boolean', 'unique_values' => 'boolean', 'on_signup' => 'boolean'];
    }

    /** @return HasMany<ProfileValue, $this> */
    public function values(): HasMany
    {
        return $this->hasMany(ProfileValue::class);
    }
}
