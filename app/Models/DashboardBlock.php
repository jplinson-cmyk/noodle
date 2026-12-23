<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** Written only by App\Personal\DashboardLayout. */
#[Unguarded]
class DashboardBlock extends Model
{
    protected function casts(): array
    {
        return ['config' => 'array'];
    }

    /** Names a block even before it has a row. Only text blocks may repeat, so only they need their id. */
    public function key(): string
    {
        return $this->type === 'text' ? "text-{$this->id}" : $this->type;
    }
}
