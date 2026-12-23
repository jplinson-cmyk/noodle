<?php

namespace App\Livewire\Reports;

use App\Support\Navigation;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;

class Index extends Report
{
    protected const TITLE = 'Reports';

    public function render(): View
    {
        return $this->page('livewire.reports.index', ['reports' => Navigation::courseReports($this->course, Auth::user())]);
    }
}
