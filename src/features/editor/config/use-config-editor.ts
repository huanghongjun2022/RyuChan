import { useEffect, useState, useRef } from 'react'
import { toast } from 'sonner'
import { getAuthToken } from '@/lib/auth'
import { GITHUB_CONFIG } from '@/consts'
import {
    readTextFileFromRepo,
    toBase64Utf8,
    createBlob,
    createTree,
    createCommit,
    updateRef,
    getRef,
    getCommit,
    type TreeItem
} from '@/lib/github-client'
import yaml from 'js-yaml'
import { useAuthStore } from '../hooks/use-auth'
import { readFileAsText, fileToBase64NoPrefix } from '@/lib/file-utils'
import { SOCIAL_PRESETS } from './constants'

export function useConfigEditor() {
    const [configContent, setConfigContent] = useState('')
    const [, setLastFetchedContent] = useState<string | null>(null)
    const [isDirty, setIsDirty] = useState(false)
    const [loading, setLoading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [mode, setMode] = useState<'visual' | 'code'>('visual')
    const [parsedConfig, setParsedConfig] = useState<any>(null)
    const { isAuth, setPrivateKey } = useAuthStore()
    const keyInputRef = useRef<HTMLInputElement>(null)

    // Image upload state
    const [uploadingImage] = useState(false)
    const [uploadTarget, setUploadTarget] = useState<string>('')
    const imageInputRef = useRef<HTMLInputElement>(null)
    // 缓存待上传图片 { [targetKey]: { file, previewUrl } }
    const [pendingImages, setPendingImages] = useState<Record<string, { file: File, previewUrl: string }>>({})


    useEffect(() => {
        loadConfig()
    }, [isAuth])


    useEffect(() => {
        if (configContent && mode === 'visual') {
            try {
                const parsed = yaml.load(configContent) as any
                setParsedConfig(parsed)
            } catch (e) {
                console.error(e)
                toast.error('YAML 解析失败，已切换回代码模式')
                setMode('code')
            }
        }
    }, [configContent, mode])




    const loadConfig = async () => {
        try {
            setLoading(true)
            let content: string | null | undefined

            // 1. 优先从服务器注入获取（config.astro 在构建时读取本地文件注入，无需网络）
            if ((window as any).__SERVER_CONFIG__) {
                content = (window as any).__SERVER_CONFIG__
                console.log('Loaded config from server injection')
            }

            // 2. 尝试本地 fetch（dev 模式可能不可用，但值得一试）
            if (!content) {
                try {
                    const localRes = await fetch('/ryuchan.config.yaml')
                    if (localRes.ok) {
                        content = await localRes.text()
                        console.log('Loaded config from local file')
                    }
                } catch (e) {
                    console.log('Local config not available')
                }
            }

            // 3. 最后尝试从 GitHub 仓库读取 ryuchan.config.yaml
            if (!content) {
                let token: string | undefined
                try {
                    token = await getAuthToken()
                } catch (e) {
                    console.log('Public access mode')
                }

                try {
                    content = await readTextFileFromRepo(
                        token,
                        GITHUB_CONFIG.OWNER,
                        GITHUB_CONFIG.REPO,
                        'ryuchan.config.yaml',
                        GITHUB_CONFIG.BRANCH
                    )
                    if (content) {
                        console.log('Loaded config from GitHub repo')
                    }
                } catch (e) {
                    console.log('GitHub config fetch failed, using local config...')
                }
            }

            if (content) {
                if (isDirty) {
                    toast.info('检测到本地未保存更改，已跳过远程配置覆盖')
                } else {
                    setConfigContent(content)
                    try {
                        const parsed = yaml.load(content) as any
                        setParsedConfig(parsed)
                    } catch (e) {
                        console.error(e)
                    }
                }
                setLastFetchedContent(content)
            }

        } catch (error: any) {
            toast.error('加载配置失败: ' + error.message)
        } finally {
            setLoading(false)
        }
    }

    const updateConfigValue = (path: string, value: any) => {
        const baseConfig = parsedConfig || {}
        console.log('[ConfigPage] updateConfigValue', path, value)
        const newConfig = JSON.parse(JSON.stringify(baseConfig))
        const parts = path.split('.')
        let current = newConfig
        for (let i = 0; i < parts.length - 1; i++) {
            if (!current[parts[i]]) current[parts[i]] = {}
            current = current[parts[i]]
        }
        current[parts[parts.length - 1]] = value
        setParsedConfig(newConfig)
        // no localTitleType sync here; UI derives from parsedConfig
        setConfigContent(yaml.dump(newConfig))
        setIsDirty(true)
    }

    const handleSetTitleType = (value: 'image' | 'text') => {
        const baseConfig = parsedConfig || {}
        const newConfig = JSON.parse(JSON.stringify(baseConfig))
        if (!newConfig.site) newConfig.site = {}
        newConfig.site.title_type = value
        newConfig.site.titleType = value
        setParsedConfig(newConfig)
        setConfigContent(yaml.dump(newConfig))
        setIsDirty(true)
    }

    useEffect(() => {
        // Debug helper: allow calling from page context to directly set title_type
        ; (window as any).__updateSiteTitleType = (v: 'image' | 'text') => {
            const baseConfig = parsedConfig || {}
            const newConfig = JSON.parse(JSON.stringify(baseConfig))
            if (!newConfig.site) newConfig.site = {}
            newConfig.site.title_type = v
            newConfig.site.titleType = v
            setParsedConfig(newConfig)
            setConfigContent(yaml.dump(newConfig))
            setIsDirty(true)
        }
        return () => { try { delete (window as any).__updateSiteTitleType } catch (e) { } }
    }, [parsedConfig])


    const handleSocialChange = (index: number, field: string, value: any) => {
        const social = [...(parsedConfig?.user?.sidebar?.social || [])]
        if (!social[index]) social[index] = {}
        social[index][field] = value

        // Auto-set title/ariaLabel when icon changes
        if (field === 'svg') {
            const preset = SOCIAL_PRESETS.find(p => p.value === value)
            if (preset) {
                social[index].title = preset.label
                social[index].ariaLabel = preset.label
            }
        }

        updateConfigValue('user.sidebar.social', social)
    }

    const addSocial = () => {
        const social = [...(parsedConfig?.user?.sidebar?.social || [])]
        social.push({
            href: '',
            title: 'New Link',
            ariaLabel: 'New Link',
            svg: 'ri:link'
        })
        updateConfigValue('user.sidebar.social', social)
    }

    const removeSocial = (index: number) => {
        const social = [...(parsedConfig?.user?.sidebar?.social || [])]
        social.splice(index, 1)
        updateConfigValue('user.sidebar.social', social)
    }

    const moveSocial = (index: number, direction: 'up' | 'down') => {
        const social = [...(parsedConfig?.user?.sidebar?.social || [])]
        if (direction === 'up' && index > 0) {
            [social[index], social[index - 1]] = [social[index - 1], social[index]]
        } else if (direction === 'down' && index < social.length - 1) {
            [social[index], social[index + 1]] = [social[index + 1], social[index]]
        }
        updateConfigValue('user.sidebar.social', social)
    }

    // --- Footer Social Button Handlers ---
    const handleFooterSocialChange = (index: number, field: string, value: any) => {
        const social = [...(parsedConfig?.user?.footer?.social || [])]
        if (!social[index]) social[index] = {}
        social[index][field] = value

        // Auto-set title/ariaLabel when icon changes
        if (field === 'svg') {
            const preset = SOCIAL_PRESETS.find(p => p.value === value)
            if (preset) {
                social[index].title = preset.label
                social[index].ariaLabel = preset.label
            }
        }

        updateConfigValue('user.footer.social', social)
    }

    const addFooterSocial = () => {
        const social = [...(parsedConfig?.user?.footer?.social || [])]
        social.push({
            href: '',
            title: 'New Link',
            ariaLabel: 'New Link',
            svg: 'ri:link'
        })
        updateConfigValue('user.footer.social', social)
    }

    const removeFooterSocial = (index: number) => {
        const social = [...(parsedConfig?.user?.footer?.social || [])]
        social.splice(index, 1)
        updateConfigValue('user.footer.social', social)
    }

    const moveFooterSocial = (index: number, direction: 'up' | 'down') => {
        const social = [...(parsedConfig?.user?.footer?.social || [])]
        if (direction === 'up' && index > 0) {
            [social[index], social[index - 1]] = [social[index - 1], social[index]]
        } else if (direction === 'down' && index < social.length - 1) {
            [social[index], social[index + 1]] = [social[index + 1], social[index]]
        }
        updateConfigValue('user.footer.social', social)
    }


    const handleSave = async () => {
        if (!window.confirm('确定保存配置吗？这将直接推送到 GitHub 仓库。')) {
            return
        }
        try {
            setSaving(true)
            const token = await getAuthToken()
            if (!token) throw new Error('未授权')


            const toastId = toast.loading('🚀 正在初始化保存...')

            let configToUpdate = parsedConfig ? JSON.parse(JSON.stringify(parsedConfig)) : null
            const treeItems: TreeItem[] = []

            // 1. Process Images
            if (Object.keys(pendingImages).length > 0) {
                const totalImages = Object.keys(pendingImages).length
                toast.loading(`📤 准备上传 ${totalImages} 张图片...`, { id: toastId })

                let idx = 1
                for (const [target, { file }] of Object.entries(pendingImages)) {
                    toast.loading(`📸 正在处理图片 (${idx}/${totalImages}): ${file.name}...`, { id: toastId })
                    const base64 = await fileToBase64NoPrefix(file)
                    let path, publicPath

                    // 处理favicon和profile.png，直接覆盖原文件
                    if (target === 'site.favicon') {
                        path = 'public/favicon.ico'
                        publicPath = '/favicon.ico'
                    } else if (target === 'user.avatar') {
                        path = 'public/profile.png'
                        publicPath = '/profile.png'
                    } else if (target === 'user.title_image') {
                        path = 'public/logo.png'
                        publicPath = '/logo.png'
                    } else if (target === 'user.qr_wechat') {
                        path = 'public/WeChat.jpg'
                        publicPath = '/WeChat.jpg'
                    } else if (target === 'user.qr_alipay') {
                        path = 'public/Alipay.jpg'
                        publicPath = '/Alipay.jpg'
                    } else {
                        // 不处理其他图片类型
                        continue
                    }

                    // Create Blob
                    const { sha } = await createBlob(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, base64, 'base64')
                    treeItems.push({
                        path: path,
                        mode: '100644',
                        type: 'blob',
                        sha: sha
                    })

                    // Update config with new path
                    if (configToUpdate) {
                        const parts = target.split('.')
                        let current = configToUpdate
                        for (let i = 0; i < parts.length - 1; i++) {
                            if (!current[parts[i]]) current[parts[i]] = {}
                            current = current[parts[i]]
                        }
                        current[parts[parts.length - 1]] = publicPath
                    }
                    idx++
                }
                setPendingImages({})
            }

            // 2. Process Config File — 直接写入 ryuchan.config.yaml
            let contentToSave = configContent
            let savedConfigContent = configContent  // 用于重置 dirty 状态
            if (mode === 'visual' && configToUpdate) {
                contentToSave = yaml.dump(configToUpdate)
                savedConfigContent = contentToSave
                setParsedConfig(configToUpdate)
                setConfigContent(contentToSave)
            } else if (mode === 'code') {
                // 代码模式：校验 YAML 格式
                try {
                    yaml.load(configContent)
                } catch {
                    toast.error('YAML 格式无效，请检查语法')
                    setSaving(false)
                    return
                }
            }

            toast.loading('正在创建配置文件 Blob...', { id: toastId })
            const configBase64 = toBase64Utf8(contentToSave)
            const { sha: configSha } = await createBlob(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, configBase64, 'base64')
            treeItems.push({
                path: 'ryuchan.config.yaml',
                mode: '100644',
                type: 'blob',
                sha: configSha
            })

            // 3. Create Commit
            toast.loading('正在获取分支信息...', { id: toastId })

            // Get current ref
            const refName = `heads/${GITHUB_CONFIG.BRANCH}`
            const ref = await getRef(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, refName)
            const currentCommitSha = ref.sha

            // Get tree of current commit
            const commit = await getCommit(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, currentCommitSha)
            const baseTreeSha = commit.tree.sha

            // Create new tree
            toast.loading('🌳 正在构建文件树...', { id: toastId })
            const { sha: newTreeSha } = await createTree(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, treeItems, baseTreeSha)

            // Create new commit
            toast.loading('💾 正在创建提交...', { id: toastId })
            const commitMessage = 'chore(config): update site configuration'
            const { sha: newCommitSha } = await createCommit(
                token,
                GITHUB_CONFIG.OWNER,
                GITHUB_CONFIG.REPO,
                commitMessage,
                newTreeSha,
                [currentCommitSha]
            )

            // Update ref
            toast.loading('🔄 正在同步远程分支...', { id: toastId })
            await updateRef(token, GITHUB_CONFIG.OWNER, GITHUB_CONFIG.REPO, refName, newCommitSha)

            // Reset dirty states
            setIsDirty(false)
            setLastFetchedContent(savedConfigContent)

            toast.success('🎉 配置更新成功！', {
                id: toastId,
                description: '更改已推送到仓库，GitHub Actions 将会自动重新部署。'
            })
        } catch (error: any) {
            console.error(error)
            toast.error('❌ 保存配置失败', {
                description: error.message
            })
        } finally {
            setSaving(false)
        }
    }

    const triggerImageUpload = (target: string) => {
        setUploadTarget(target)
        imageInputRef.current?.click()
    }

    const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file || !uploadTarget) return

        const previewUrl = URL.createObjectURL(file)
        setPendingImages(prev => ({ ...prev, [uploadTarget]: { file, previewUrl } }))

        // Update preview in UI immediately
        updateConfigValue(uploadTarget, previewUrl)

        setUploadTarget('')
        if (imageInputRef.current) imageInputRef.current.value = ''
        toast.info('图片已缓存，保存配置时会统一上传')
    }

    const handleImportKey = () => {
        keyInputRef.current?.click()
    }

    const onChoosePrivateKey = async (file: File) => {
        try {
            const pem = await readFileAsText(file)
            if (!pem || pem.trim().length === 0) {
                throw new Error('密钥文件为空')
            }
            if (!pem.includes('BEGIN') && !pem.includes('PRIVATE')) {
                throw new Error('无效的密钥格式，请确保选择 .pem 文件')
            }
            setPrivateKey(pem)
            toast.success('密钥导入成功')
        } catch (e: any) {
            console.error('Key import error:', e)
            toast.error('密钥导入失败: ' + (e?.message || '未知错误'))
        }
    }

    const currentTitleType = parsedConfig?.site?.title_type || parsedConfig?.site?.titleType || 'text'


    return {
        addFooterSocial,
        addSocial,
        configContent,
        currentTitleType,
        handleFooterSocialChange,
        handleImageSelect,
        handleImportKey,
        handleSave,
        handleSetTitleType,
        handleSocialChange,
        imageInputRef,
        isAuth,
        keyInputRef,
        loading,
        mode,
        moveFooterSocial,
        moveSocial,
        onChoosePrivateKey,
        parsedConfig,
        removeFooterSocial,
        removeSocial,
        saving,
        setConfigContent,
        setIsDirty,
        setMode,
        triggerImageUpload,
        updateConfigValue,
        uploadTarget,
        uploadingImage
    }
}
