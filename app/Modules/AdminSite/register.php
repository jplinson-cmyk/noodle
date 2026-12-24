<?php

use App\Settings\ApplySettings;
use App\Settings\SettingsRegistry;

ApplySettings::register();

$pages = SettingsRegistry::pages();

return [
    'admin' => [
        ...array_map(fn (string $name, array $page) => [
            'tab' => $page['tab'], 'group' => $page['group'], 'label' => $page['label'], 'order' => $page['order'],
            'route' => 'admin.settings.page', 'params' => ['page' => $name], 'can' => 'manage-settings',
        ], array_keys($pages), $pages),
        ['tab' => 'Plugins', 'group' => 'Add-ons', 'label' => 'Add-ons', 'route' => 'admin.addons', 'order' => 5, 'can' => 'manage-settings'],
        ['tab' => 'Appearance', 'group' => 'Theme', 'label' => 'Themes', 'route' => 'admin.addons', 'params' => ['kind' => 'theme'], 'order' => 15, 'can' => 'manage-settings'],
        ['tab' => 'Plugins', 'group' => 'Activities', 'label' => 'Activity types', 'route' => 'admin.plugins', 'order' => 10, 'can' => 'manage-settings'],
        ['tab' => 'Reports', 'group' => 'Reports', 'label' => 'Logs', 'route' => 'admin.audit', 'order' => 10, 'can' => 'view-audit-log'],
        ['tab' => 'Reports', 'group' => 'Reports', 'label' => 'Setting changes', 'route' => 'admin.config-changes', 'order' => 20, 'can' => 'view-audit-log'],
        ['tab' => 'Reports', 'group' => 'Reports', 'label' => 'Security checks', 'route' => 'admin.security', 'order' => 30, 'can' => 'manage-settings'],
    ],
];
