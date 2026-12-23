<?php

use App\Models\AuditEvent;
use Illuminate\Support\Facades\Schedule;

Schedule::command('model:prune', ['--model' => [AuditEvent::class]])->daily()->name('delete-old-log-entries');
