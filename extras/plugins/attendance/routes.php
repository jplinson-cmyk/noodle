<?php

use Addons\Attendance\Livewire\Register;
use Addons\Attendance\Livewire\Report;
use Illuminate\Support\Facades\Route;

Route::livewire('sessions/{session}', Register::class)->whereNumber('session')->name('register');
Route::livewire('activities/{activity}/report', Report::class)->name('report');
