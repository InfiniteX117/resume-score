export const SAMPLE_RESUME = {
    education: {
        school: '南京大学',
        degree: '本科',
        major: '软件工程',
        gpa: 3.8,
        gpaScale: 4.0,
        studyMode: 'fullTime'
    },
    targetRole: 'back_end',
    experiences: [
        {
            company: '字节跳动',
            role: '后端开发实习生',
            kind: 'internship',
            start: '2025-03',
            end: '2025-08',
            months: 6,
            relevance: 'high',
            bullets: [
                '负责推荐接口的缓存层改造，P99 从 120ms 降到 35ms',
                '独立完成 3 个内部工具的接口开发，覆盖 2000+ 次/日调用'
            ]
        },
        {
            role: '学生会技术部部长',
            kind: 'campus',
            start: '2024-09',
            end: '2025-06',
            months: 10,
            bullets: [
                '带 6 人小组维护院系官网，累计服务 3000+ 学生'
            ]
        }
    ],
    projects: [
        {
            name: '校园二手交易平台',
            role: '后端负责人',
            stack: [
                'Java',
                'Spring Boot',
                'MySQL',
                'Redis'
            ],
            metrics: [
                '注册用户 3000+',
                '日活 400'
            ],
            links: [
                'https://github.com/example/campus-market'
            ],
            teamSize: 4,
            isOnline: true
        },
        {
            name: '分布式限流组件',
            role: '独立开发',
            stack: [
                'Java',
                'Redis'
            ],
            metrics: [
                'QPS 5000'
            ],
            links: [
                'https://github.com/example/rate-limiter'
            ],
            awards: [
                '校级开源比赛二等奖'
            ]
        }
    ],
    skills: [
        {
            name: 'Java',
            evidence: 'used'
        },
        {
            name: 'Spring Boot',
            evidence: 'used'
        },
        {
            name: 'MySQL',
            evidence: 'used'
        },
        {
            name: 'Redis',
            evidence: 'used'
        },
        {
            name: 'Linux',
            evidence: 'listed'
        },
        {
            name: 'Git',
            evidence: 'used'
        },
        {
            name: 'Docker',
            evidence: 'listed'
        }
    ],
    certificates: [
        {
            name: 'CET-6',
            level: '580'
        }
    ]
};
