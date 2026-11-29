import { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
    return {
        name: 'SHAKES',
        short_name: 'SHAKES',
        description: 'Tu nube privada: archivos, documentos y proyectos.',
        start_url: '/dashboard',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0b0b0c',
        orientation: 'any',
        categories: ['productivity', 'utilities'],
        icons: [
            {
                src: '/logo-192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'any',
            },
            {
                src: '/logo-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any',
            },
            {
                src: '/brand/icon-maskable-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'maskable',
            },
            {
                src: '/brand/favicon.svg',
                sizes: 'any',
                type: 'image/svg+xml',
            },
        ],
        shortcuts: [
            {
                name: 'Archivos',
                short_name: 'Archivos',
                url: '/dashboard',
                icons: [{ src: '/logo-192.png', sizes: '192x192' }],
            },
            {
                name: 'Notas',
                short_name: 'Notas',
                url: '/dashboard/notes',
                icons: [{ src: '/logo-192.png', sizes: '192x192' }],
            },
            {
                name: 'Calendario',
                short_name: 'Cal',
                url: '/dashboard/calendar',
                icons: [{ src: '/logo-192.png', sizes: '192x192' }],
            },
        ],
    };
}
